"""Fix loop pure parts (PLAN.md §5, §20). No I/O here: the executor and the graph call these.

- apply_edits: the fixer's find-and-replace edits -> FileChanges. Exact match once, else a unique
  whitespace-tolerant line match, else an error sent back to the fixer. Never a guess.
- syntax_errors: broken Python never costs a CI run.
- off_plan: files outside the human-approved plan need approval.
- fingerprint: the same failure on another run hashes the same (numbers, paths, addresses removed).
- stop_reason: code decides when the loop stops.
"""

import ast
import difflib
import hashlib
import re
from dataclasses import dataclass, field

from app.schemas import Edit, FileChange
from app.tools import _ERR


@dataclass
class EditResult:
    changes: list[FileChange] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


def _line_match(text: str, old: str, new: str) -> tuple[str | None, int]:
    """Whitespace-tolerant fallback: match whole lines, ignoring indentation and trailing spaces."""
    want = [ln.strip() for ln in old.strip("\n").splitlines()]
    if not want or not any(want):
        return None, 0
    lines = text.splitlines(keepends=True)
    norm = [ln.strip() for ln in lines]
    hits = [i for i in range(len(lines) - len(want) + 1) if norm[i : i + len(want)] == want]
    if len(hits) != 1:
        return None, len(hits)
    i = hits[0]
    end = lines[i + len(want) - 1]
    nl = "\n" if end.endswith("\n") else ""
    repl = new.rstrip("\n") + nl
    return "".join(lines[:i]) + repl + "".join(lines[i + len(want) :]), 1


def _apply_one(text: str | None, ed: Edit) -> tuple[str | None, str | None]:
    """Returns (new_text, error)."""
    if ed.old == "":
        if text is not None:
            return None, f"{ed.path}: already exists; give the exact old text to replace"
        return ed.new, None
    if text is None:
        return None, f"{ed.path}: not loaded or does not exist; ask for it in need_files or create it with empty old text"
    if ed.old == ed.new:
        return None, f"{ed.path}: edit changes nothing (old == new)"
    n = text.count(ed.old)
    if n == 1:
        return text.replace(ed.old, ed.new, 1), None
    if n > 1:
        return None, f"{ed.path}: old text matches {n} times; include more surrounding lines so it is unique"
    out, hits = _line_match(text, ed.old, ed.new)
    if out is not None:
        return out, None
    if hits > 1:
        return None, f"{ed.path}: old text matches {hits} times (ignoring whitespace); include more surrounding lines"
    return None, f"{ed.path}: old text not found; copy it exactly from the current file"


def apply_edits(files: dict[str, str | None], edits: list[Edit]) -> EditResult:
    """Apply edits in order against files (path -> content, None = absent). All or nothing."""
    cur: dict[str, str | None] = dict(files)
    reasons: dict[str, list[str]] = {}
    errors: list[str] = []
    for ed in edits:
        new, err = _apply_one(cur.get(ed.path), ed)
        if err:
            errors.append(err)
            continue
        cur[ed.path] = new
        reasons.setdefault(ed.path, [])
        if ed.reason and ed.reason not in reasons[ed.path]:
            reasons[ed.path].append(ed.reason)
    if errors:
        return EditResult(errors=errors)
    changes = [
        FileChange(path=p, before=files.get(p), after=cur[p], reason="; ".join(rs))
        for p, rs in reasons.items()
        if cur[p] != files.get(p)
    ]
    return EditResult(changes=changes)


def syntax_errors(changes: list[FileChange]) -> list[str]:
    out = []
    for c in changes:
        if c.path.endswith(".py") and c.after is not None:
            try:
                ast.parse(c.after, filename=c.path)
            except SyntaxError as e:
                out.append(f"{c.path} line {e.lineno}: {e.msg}")
    return out


def norm_path(p: str) -> str:
    p = p.strip().replace("\\", "/")
    while p.startswith(("./", "/")):
        p = p[1:] if p.startswith("/") else p[2:]
    return p


def off_plan(changes: list[FileChange], plan_files: list[str]) -> list[str]:
    allowed = {norm_path(p) for p in plan_files}
    extra = [c.path for c in changes if norm_path(c.path) not in allowed]
    if not extra:
        return []
    return [f"Touches files outside the approved plan: {', '.join(extra)}. Fixer's reasons: "
            + "; ".join(f"{c.path}: {c.reason or 'no reason given'}" for c in changes if c.path in extra)]


_NOISE = [
    (re.compile(r"/home/runner/work/[^/\s]+/[^/\s]+/"), ""),
    (re.compile(r"[A-Za-z]:\\[^\s]*\\"), ""),
    (re.compile(r"0x[0-9a-fA-F]+"), "H"),
    (re.compile(r"\b[0-9a-f]{7,40}\b"), "S"),
    (re.compile(r"\d+(\.\d+)?"), "N"),
    (re.compile(r"\s+"), " "),
]


def _normalize(line: str) -> str:
    for rx, sub in _NOISE:
        line = rx.sub(sub, line)
    return line.strip()


def fingerprint(lines: list[str]) -> str:
    """Stable ID for 'the same failure'. Built from the first error lines, noise removed."""
    errs = [ln for ln in lines if _ERR.search(ln)]
    pick = errs[:6] if errs else [ln for ln in lines if ln.strip()][-5:]
    seen: list[str] = []
    for ln in pick:
        n = _normalize(ln)
        if n and n not in seen:
            seen.append(n)
    return "fp_" + hashlib.sha1("\n".join(seen).encode()).hexdigest()[:10]


def stop_reason(
    attempts: list[dict],
    *,
    started_at: float,
    now: float,
    tokens: int,
    max_attempts: int,
    wall_s: int,
    token_budget: int,
) -> str | None:
    """Why the loop must stop after the latest attempt, or None to try again. A pass is never stopped."""
    if not attempts or attempts[-1].get("passed"):
        return None
    if len(attempts) >= max_attempts:
        return f"Used all {max_attempts} fix attempts."
    if len(attempts) >= 2 and attempts[-1].get("fingerprint") and attempts[-1]["fingerprint"] == attempts[-2].get("fingerprint"):
        fp = attempts[-1]["fingerprint"]
        if fp == "panel_rejected":
            return "The reviewer panel rejected two patches in a row."
        if fp == "user_rejected":
            return "You rejected two patches in a row."
        return "The same error showed up twice in a row; another attempt is unlikely to help."
    if now - started_at >= wall_s:
        return f"The fix loop used its {wall_s // 60} min time budget."
    if tokens >= token_budget:
        return f"The job used its token budget ({token_budget:,} tokens)."
    return None


def failure_excerpt(lines: list[str], n: int = 40) -> str:
    """The failed step around its first error: what the fixer sees about a failed attempt."""
    err_at = next((i for i, ln in enumerate(lines) if ln.startswith("##[error]")), None)
    section = 0
    if err_at is not None:
        section = max((i for i in range(err_at) if lines[i].startswith("##[group]Run")), default=0)
    hits = [i for i in range(section, len(lines)) if _ERR.search(lines[i])]
    center = hits[0] if hits else max(section, len(lines) - n)
    start = max(section, center - n // 2)
    return "\n".join(lines[start : start + n])


def unified(changes: list[FileChange], max_chars: int = 12000) -> str:
    """A unified diff of the applied patch, for approval cards and the panel."""
    out = []
    for c in changes:
        a = "/dev/null" if c.before is None else f"a/{c.path}"
        b = "/dev/null" if c.after is None else f"b/{c.path}"
        out += difflib.unified_diff(
            (c.before or "").splitlines(), (c.after or "").splitlines(), a, b, lineterm="", n=3
        )
    text = "\n".join(out)
    return text if len(text) <= max_chars else text[:max_chars] + "\n... (diff truncated)"


# ---------------------------------------------------------------- restore points (PLAN.md §6)


def restore_points(sandbox: dict | None, attempts: list[dict]) -> list[dict]:
    """Each pushed attempt is one commit on the sandbox branch, plus the original failing commit."""
    if not (sandbox or {}).get("failing_sha"):
        return []
    pts = [{"choice": "restore_0", "n": 0, "sha": sandbox["failing_sha"], "label": "the original failing commit"}]
    for a in attempts:
        if a.get("sha"):
            pts.append({"choice": f"restore_{a['n']}", "n": a["n"], "sha": a["sha"],
                        "label": f"attempt {a['n']}: {(a.get('note') or '')[:80]}"})
    return pts


def files_at(base: dict[str, str | None], attempts: list[dict], n: int) -> dict[str, str | None]:
    """The fixer's view of the files at restore point n: the base plus every pushed attempt up to n."""
    out = dict(base)
    for a in attempts:
        if a.get("sha") and a["n"] <= n:
            out.update(a.get("after") or {})
    return out
