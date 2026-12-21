"""Deterministic repo map (PLAN.md §3 "Repo mapper", §12 build_repo_map).

Pure functions build the map from a list of paths and the Python sources: file tree, config files,
the internal Python import graph and a Mermaid flowchart. fetch_snapshot() is the only I/O: one
git-trees call for the paths and, for repos with a Python part (even a minority), one capped tarball download read in memory
(never extracted to disk, never executed).

Paths and sources come from the repo, so everything here is untrusted data: callers redact and wrap it.
"""

import ast
import io
import posixpath
import re
import tarfile
from collections import Counter

from app.github import GitHub, ToolError
from app.redact import redact, wrap_untrusted
from app.tools import _Ctx, _err, evidence, is_test_path

MAX_PY_FILES = 400
MAX_PY_BYTES = 200_000  # per file
MAX_TARBALL_BYTES = 25_000_000  # Railway has 512 MB of RAM; the tarball is read in memory
MAX_TEXT = 6000
_SKIP_DIR = re.compile(r"(^|/)(node_modules|\.venv|venv|site-packages|vendor|third_party|\.git|dist|build)/")

_STACK = {
    ".py": "python",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".go": "go",
    ".rs": "rust",
    ".java": "java",
    ".kt": "kotlin",
    ".rb": "ruby",
    ".php": "php",
    ".cs": "csharp",
    ".c": "c",
    ".cpp": "cpp",
    ".swift": "swift",
}

_CONFIG = re.compile(
    r"(^|/)(pyproject\.toml|setup\.(py|cfg)|requirements[^/]*\.txt|constraints[^/]*\.txt|tox\.ini|pytest\.ini|"
    r"noxfile\.py|conftest\.py|Pipfile(\.lock)?|poetry\.lock|uv\.lock|\.python-version|"
    r"package\.json|tsconfig[^/]*\.json|\.nvmrc|go\.mod|Cargo\.toml|Gemfile|Makefile|Dockerfile[^/]*|"
    r"docker-compose[^/]*\.ya?ml|\.pre-commit-config\.yaml|\.env\.example)$"
    r"|^\.github/workflows/[^/]+\.ya?ml$"
)


# ---------------------------------------------------------------- Python modules and imports


def module_name(path: str) -> str | None:
    """Repo path -> dotted module name, or None for non-Python files. Handles src/ layout and __init__."""
    if not path.endswith(".py"):
        return None
    p = path.removeprefix("src/")
    parts = p[:-3].split("/")
    if parts[-1] == "__init__":
        parts = parts[:-1]
    return ".".join(parts) or None


def _specs(source: str, module: str, is_package: bool) -> list[tuple[str, list[str]]]:
    """Import statements as (target module, imported names). Relative imports resolved. [] on bad syntax."""
    try:
        tree = ast.parse(source)
    except (SyntaxError, ValueError):
        return []
    pkg = module.split(".") if is_package else module.split(".")[:-1]
    out: list[tuple[str, list[str]]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            out += [(a.name, []) for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                up = node.level - 1
                if up > len(pkg):
                    continue  # climbs above the repo root
                base = pkg[: len(pkg) - up]
                target = ".".join([*base, *(node.module.split(".") if node.module else [])])
            else:
                target = node.module or ""
            if target:
                out.append((target, [a.name for a in node.names if a.name != "*"]))
    return out


def imports_of(source: str, module: str, is_package: bool) -> set[str]:
    """Every module name an import could refer to (target, and target.name for from-imports)."""
    names: set[str] = set()
    for target, imported in _specs(source, module, is_package):
        names.add(target)
        names.update(f"{target}.{n}" for n in imported)
    return names


def _resolve(name: str, mods: dict[str, str]) -> str | None:
    """Longest prefix of a dotted name that is a module in this repo."""
    parts = name.split(".")
    for i in range(len(parts), 0, -1):
        hit = mods.get(".".join(parts[:i]))
        if hit:
            return hit
    return None


def import_graph(sources: dict[str, str]) -> list[tuple[str, str]]:
    """Internal import edges (importer path, imported path). Third-party and stdlib imports are dropped."""
    mods: dict[str, str] = {}
    for path in sources:
        m = module_name(path)
        if m:
            mods.setdefault(m, path)
    edges: set[tuple[str, str]] = set()
    for path, src in sources.items():
        m = module_name(path)
        if not m:
            continue
        for target, imported in _specs(src, m, path.endswith("__init__.py")):
            # "from pkg import sub": an edge to pkg/sub.py, not also to pkg/__init__.py
            exact = [mods[f"{target}.{n}"] for n in imported if f"{target}.{n}" in mods]
            dests = exact or [_resolve(target, mods)]
            edges.update((path, d) for d in dests if d and d != path)
    return sorted(edges)


# ---------------------------------------------------------------- tree, configs, stack


def config_files(paths: list[str], limit: int = 40) -> list[str]:
    return [p for p in paths if _CONFIG.search(p) and not _SKIP_DIR.search(p)][:limit]


def detect_stack(paths: list[str]) -> str:
    c = Counter(_STACK.get(posixpath.splitext(p)[1]) for p in paths if not _SKIP_DIR.search(p))
    c.pop(None, None)
    return c.most_common(1)[0][0] if c else "unknown"


MIN_PY_LIBRARY_FILES = 3  # a mixed repo with a real Python part, not just a few helper scripts


def has_python(paths: list[str]) -> bool:
    """True when the repo has Python worth graphing, even if another language is the majority."""
    if detect_stack(paths) == "python":
        return True
    lib = [p for p in paths if p.endswith(".py") and not _SKIP_DIR.search(p) and _py_rank(p) == 0]
    return len(lib) >= MIN_PY_LIBRARY_FILES


def tree_summary(paths: list[str], max_lines: int = 40) -> str:
    """Top-level entries with file counts, one level of subfolders. Bounded."""
    top: dict[str, Counter] = {}
    root_files: list[str] = []
    for p in paths:
        if _SKIP_DIR.search(p):
            continue
        parts = p.split("/")
        if len(parts) == 1:
            root_files.append(p)
            continue
        sub = parts[1] + "/" if len(parts) > 2 else ""
        top.setdefault(parts[0], Counter())[sub] += 1
    lines: list[str] = []
    for d in sorted(top):
        cnt = top[d]
        lines.append(f"{d}/ ({sum(cnt.values())} files)")
        lines += [f"  {d}/{s} ({n})" for s, n in sorted(cnt.items()) if s][:8]
    lines += sorted(root_files)
    if len(lines) > max_lines:
        lines = [*lines[:max_lines], f"... {len(lines) - max_lines} more"]
    return "\n".join(lines)


# ---------------------------------------------------------------- Mermaid


def _label(s: str) -> str:
    return re.sub(r"[^\w./ ()-]", "_", s)[:60]


def mermaid(
    edges: list[tuple[str, str]], nodes: list[str] | None = None, max_nodes: int = 40, max_edges: int = 60
) -> tuple[str, dict[str, str]]:
    """Flowchart of the import graph. Returns (chart, path -> node id) so the UI can highlight files.

    Big graphs collapse to folders, then to top-level folders. Test files get the 'test' class.
    """
    files = sorted({x for e in edges for x in e} | set(nodes or []))

    def group(depth: int):
        """depth 0: one node per file; depth d: one node per folder, cut to its first d parts."""
        if depth == 0:
            return {f: f for f in files}
        return {f: "/".join(posixpath.dirname(f).split("/")[:depth]) or "(root)" for f in files}

    # Collapse one folder level at a time, so a src/ layout keeps its packages instead of one box.
    level = 0
    g = group(0)
    deepest = max((f.count("/") for f in files), default=0)
    for depth in range(deepest, 0, -1):
        if len(set(g.values())) <= max_nodes:
            break
        level, g = depth, group(depth)

    groups = sorted(set(g.values()))
    gid = {name: f"n{i}" for i, name in enumerate(groups)}
    ids = {f: gid[g[f]] for f in files}
    lines = ["flowchart LR"]
    if level:
        lines.append(f"  %% collapsed to folders ({level} levels deep): {len(files)} modules")
    # Drop the folder prefix every node shares (src/google/adk/...), so labels stay short.
    common = posixpath.commonpath(groups) if len(groups) > 1 and all(x != "(root)" for x in groups) else ""
    if common and common in groups:  # one node IS the prefix: keep the parent so it still has a name
        common = posixpath.dirname(common)
    if common:
        lines.append(f"  %% paths relative to {common}/")
    for name in groups:
        members = [f for f in files if g[f] == name]
        short = name[len(common) + 1 :] if common else name
        label = short if level == 0 else f"{short}/ ({len(members)})"
        lines.append(f'  {gid[name]}["{_label(label)}"]')
    # When there are too many arrows, keep the ones that carry the most file-level imports.
    weight = Counter((ids[a], ids[b]) for a, b in edges if ids[a] != ids[b])
    gedges = sorted(weight, key=lambda e: (-weight[e], e))
    lines += [f"  {a} --> {b}" for a, b in sorted(gedges[:max_edges])]
    if len(gedges) > max_edges:
        lines.append(f"  %% {len(gedges) - max_edges} more edges not drawn")
    tests = [gid[n] for n in groups if all(is_test_path(f) for f in files if g[f] == n)]
    if tests:
        lines.append("  classDef test stroke-dasharray: 4 3")
        lines += [f"  class {t} test" for t in tests]
    return "\n".join(lines), ids


# ---------------------------------------------------------------- the map


def build_repo_map(paths: list[str], sources: dict[str, str], notes: list[str] | None = None) -> dict:
    stack = detect_stack(paths)
    configs = config_files(paths)
    tree = tree_summary(paths)
    py = [p for p in paths if p.endswith(".py") and not _SKIP_DIR.search(p)]
    edges = import_graph(sources) if sources else []
    chart, ids = (None, {})
    if sources:
        loose = [p for p in sources if not is_test_path(p)][:20] if not edges else None
        chart, ids = mermaid(edges, nodes=loose)

    fan_in = Counter(b for _, b in edges)
    text = [f"stack: {stack} ({len(paths)} files, {len(py)} Python files)"]
    if notes:
        text += [f"note: {n}" for n in notes]
    if stack != "python" and sources:
        text.append(f"note: mixed repo; the import graph covers only the Python part, not the {stack} code")
    text += ["config files:", *(f"  {c}" for c in configs or ["(none found)"]), "tree:", tree]
    if edges:
        text.append("most imported modules: " + ", ".join(f"{p} ({n})" for p, n in fan_in.most_common(8)))
        text.append("import graph (A -> B means A imports B):")
        text += [f"  {a} -> {b}" for a, b in edges[:120]]
    elif has_python(paths):
        text.append("import graph: no internal imports found" if sources else "import graph: sources not fetched")
    return {
        "stack": stack,
        "files": len(paths),
        "py_files": len(py),
        "configs": configs,
        "tree": tree,
        "edges": [list(e) for e in edges[:300]],
        "mermaid": chart,
        "node_ids": ids,
        "notes": notes or [],
        "text": "\n".join(text)[:MAX_TEXT],
    }


async def fetch_snapshot(gh: GitHub, full: str, sha: str) -> tuple[list[str], dict[str, str], list[str]]:
    """(paths, python sources, notes) at a commit. Two GitHub requests at most."""
    notes: list[str] = []
    tree = await gh.json(f"/repos/{full}/git/trees/{sha}", recursive=1)
    paths = sorted(e["path"] for e in tree.get("tree", []) if e.get("type") == "blob")
    if tree.get("truncated"):
        notes.append("the file list is truncated (very large repo)")
    sources: dict[str, str] = {}
    if not has_python(paths):
        return paths, sources, notes
    try:
        blob = await gh.tarball(full, sha, MAX_TARBALL_BYTES)
    except ToolError as e:
        notes.append(f"Python sources not fetched ({e.code}); no import graph")
        return paths, sources, notes
    with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as tar:
        members = []
        for m in tar.getmembers():
            name = m.name.split("/", 1)[1] if "/" in m.name else ""
            if m.isfile() and name.endswith(".py") and m.size <= MAX_PY_BYTES and not _SKIP_DIR.search(name):
                members.append((name, m))
        if len(members) > MAX_PY_FILES:
            notes.append(f"import graph covers {MAX_PY_FILES} of {len(members)} Python files, library code first")
        # The library first, then tests, then samples and docs: a repo full of examples must not crowd out src/.
        members.sort(key=lambda nm: (_py_rank(nm[0]), nm[0].count("/"), nm[0]))
        for name, m in members[:MAX_PY_FILES]:
            f = tar.extractfile(m)
            if f:
                sources[name] = f.read().decode("utf-8", errors="replace")
    return paths, sources, notes


_EXTRA_DIR = re.compile(r"(^|/)(samples?|examples?|contributing|docs?|benchmarks?|scripts?|tutorials?|notebooks?)/")


def _py_rank(path: str) -> int:
    if _EXTRA_DIR.search(path):
        return 2
    return 1 if is_test_path(path) else 0


# ---------------------------------------------------------------- the tool (cached per repo + commit)

_MAP_CACHE: dict[tuple[str, str], dict] = {}


async def get_repo_map(gh: GitHub, run_url: str) -> dict:
    """The repo map at the failing commit. 'ui' holds the chart for the UI; the model never sees it."""
    try:
        ctx = await _Ctx.get(gh, run_url)
        sha = ctx.run["head_sha"]
        key = (ctx.ref.full, sha)
        cached = key in _MAP_CACHE
        if not cached:
            paths, sources, notes = await fetch_snapshot(gh, ctx.ref.full, sha)
            _MAP_CACHE[key] = build_repo_map(paths, sources, notes)
            if len(_MAP_CACHE) > 32:
                _MAP_CACHE.pop(next(iter(_MAP_CACHE)))
        m = _MAP_CACHE[key]
        text = redact(m["text"])
        src = f"repo map {ctx.ref.full}@{sha[:7]}"
        return {
            "ok": True,
            "repo": ctx.ref.full,
            "sha": sha,
            "stack": m["stack"],
            "files": m["files"],
            "py_files": m["py_files"],
            "import_edges": len(m["edges"]),
            "cached": cached,
            "map": wrap_untrusted(text, src),
            "evidence": [evidence("repo_map", src, text)],
            "ui": {k: m[k] for k in ("stack", "files", "py_files", "configs", "mermaid", "node_ids", "notes")}
            | {"repo": ctx.ref.full, "sha": sha, "cached": cached},
        }
    except Exception as e:  # noqa: BLE001
        return _err(e)
