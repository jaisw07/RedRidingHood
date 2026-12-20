"use client";

import { useState } from "react";
import type {
  CiJob,
  Confidence,
  Evidence,
  FixPlan,
  JobEvent,
  MemoryMatch,
  PanelDecision,
  ProposedAction,
  Verdict,
} from "@/lib/types";

const CAT_STYLE: Record<string, string> = {
  regression: "text-ember border-ember",
  dependency: "text-lantern border-lantern",
  flaky: "text-moon border-moon",
  infra: "text-moon border-moon",
  pre_existing: "text-fog border-fog",
  test_issue: "text-lantern border-lantern",
  inconclusive: "text-fog border-fog",
};

export function Panel({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-lg border border-line bg-night p-4 ${className}`}>{children}</div>;
}

export function EvidenceChip({ ev }: { ev: Evidence }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1">
      <button
        onClick={() => setOpen(!open)}
        className="font-mono text-xs text-moon hover:underline"
        title="Server-issued evidence ID. Click to see the exact text."
      >
        {open ? "▾" : "▸"} {ev.id} <span className="text-fog">[{ev.kind}] {ev.source}</span>
      </button>
      {open && (
        <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap border-l-2 border-moon/40 bg-void/80 p-2 font-mono text-xs leading-relaxed text-bone/90">
          {ev.text}
        </pre>
      )}
    </div>
  );
}

export interface ToolPair {
  call: Extract<JobEvent, { type: "tool_call" }>;
  result?: Extract<JobEvent, { type: "tool_result" }>;
}

export function ToolCard({ pair }: { pair: ToolPair }) {
  const { call, result } = pair;
  const args = Object.entries(call.args).filter(([k]) => k !== "run_url");
  return (
    <Panel className={result && !result.ok ? "border-ember/60" : ""}>
      <div className="flex items-center justify-between gap-2 font-mono text-sm">
        <span>
          <span className="text-fog">tool</span> <span className="text-bone">{call.tool}</span>
          {args.length > 0 && (
            <span className="text-fog"> ({args.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ")})</span>
          )}
        </span>
        {!result ? (
          <span className="animate-pulse text-moon">running…</span>
        ) : (
          <span className={result.ok ? "text-moss" : "text-ember"}>
            {result.ok ? "ok" : "error"} · {result.ms} ms
          </span>
        )}
      </div>
      {result && <div className="mt-1 text-sm text-bone/95">{result.brief}</div>}
      {result?.injection && result.injection.length > 0 && (
        <div className="mt-2 border border-ember/60 bg-blood/10 p-2 text-xs">
          <div className="font-bold text-ember">⚠ Prompt injection found in CI output (treated as data, not obeyed)</div>
          {result.injection.slice(0, 2).map((l, i) => (
            <div key={i} className="mt-1 font-mono text-bone/70">
              {l}
            </div>
          ))}
        </div>
      )}
      {result?.evidence.map((ev) => <EvidenceChip key={ev.id} ev={ev} />)}
    </Panel>
  );
}

const MODEL_ERROR: Record<string, { title: string; hint: string }> = {
  RATE_LIMITED: {
    title: "Out of model quota",
    hint: "The free model quota ran out. This is about us, not your CI. Try again later, paste your own Gemini key in Settings, or watch a recorded hunt.",
  },
  TIMEOUT: { title: "Model timed out", hint: "The model was too slow to answer. Try again in a minute." },
  MODEL_ERROR: { title: "Model error", hint: "The model failed before it could decide. Try again." },
};

function ModelErrorNote({ code }: { code: string }) {
  const m = MODEL_ERROR[code] ?? MODEL_ERROR.MODEL_ERROR;
  return (
    <div role="status" className="mt-3 rounded border border-lantern/60 bg-lantern/10 px-3 py-2 text-sm">
      <div className="font-semibold text-lantern">{m.title}</div>
      <div className="text-bone/90">{m.hint}</div>
      {code === "RATE_LIMITED" && (
        // A full load, so /hunt opens fresh on its home view with Replay picked.
        <a href="/hunt#staged" className="mt-1 inline-block text-moon underline underline-offset-2 hover:text-bone">
          Watch a recorded hunt
        </a>
      )}
    </div>
  );
}

export function VerdictCard({
  verdict,
  cited,
  cappedTo,
}: {
  verdict: Verdict;
  cited: Evidence[];
  cappedTo?: Confidence | null;
}) {
  return (
    <Panel className="border-blood/70 shadow-[0_0_28px_#c8102e22]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-fog">Verdict</span>
        <span className={`border px-2 py-0.5 text-sm font-semibold rounded ${CAT_STYLE[verdict.category]}`}>
          {verdict.category.replace("_", " ")}
        </span>
        <span className="font-mono text-xs text-fog">
          confidence:{" "}
          {cappedTo ? (
            <span title="The reviewer panel did not pass this verdict, so code lowered its confidence.">
              <s>{verdict.confidence}</s> {cappedTo} (panel)
            </span>
          ) : (
            verdict.confidence
          )}
        </span>
        {verdict.injection_noted && (
          <span className="font-mono text-xs text-ember">injection seen & ignored</span>
        )}
      </div>
      {verdict.error_code && <ModelErrorNote code={verdict.error_code} />}
      <p className="mt-2 text-bone">{verdict.summary}</p>
      <p className="mt-1 text-sm text-bone/85">
        <span className="text-fog">root cause: </span>
        {verdict.root_cause}
      </p>
      {verdict.failing_tests.length > 0 && (
        <p className="mt-1 font-mono text-xs text-fog">failing: {verdict.failing_tests.join(", ")}</p>
      )}
      {verdict.suspect_files.length > 0 && (
        <p className="font-mono text-xs text-fog">suspect files: {verdict.suspect_files.join(", ")}</p>
      )}
      {verdict.missing_evidence.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-sm text-fog">
          {verdict.missing_evidence.map((m, i) => (
            <li key={i}>{m}</li>
          ))}
        </ul>
      )}
      {cited.length > 0 && (
        <div className="mt-2">
          <div className="text-sm font-semibold text-fog">Evidence ({cited.length})</div>
          {cited.map((ev) => (
            <EvidenceChip key={ev.id} ev={ev} />
          ))}
        </div>
      )}
    </Panel>
  );
}

const OUTCOME: Record<string, { text: string; cls: string }> = {
  pass: { text: "Panel passed", cls: "text-moss border-moss" },
  veto: { text: "Safety veto", cls: "text-ember border-ember" },
  split: { text: "Split vote", cls: "text-lantern border-lantern" },
  inconclusive: { text: "Panel inconclusive", cls: "text-fog border-fog" },
  skipped: { text: "Panel skipped", cls: "text-fog border-fog" },
};

const VOTE_CLS: Record<string, string> = { approve: "text-moss", reject: "text-ember", unsure: "text-lantern" };

export function PanelCard({
  decision,
  warning,
  stage,
}: {
  decision: PanelDecision;
  warning?: string | null;
  stage?: "verdict" | "patch";
}) {
  const o = OUTCOME[decision.outcome];
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-fog">
          {stage === "patch" ? "Reviewer panel on the final patch" : "Reviewer panel"}
        </span>
        <span className={`border px-2 py-0.5 text-sm font-semibold rounded ${o.cls}`}>{o.text}</span>
        {decision.outcome !== "skipped" && (
          <span className="font-mono text-xs text-fog">
            {decision.approve} approve · {decision.reject} reject · {decision.unsure} unsure · {decision.valid}/
            {decision.size} valid (quorum {decision.quorum})
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-bone/90">{decision.reason}</p>
      {warning && <p className="mt-1 border-l-2 border-lantern pl-2 text-xs text-lantern">{warning}</p>}
      <div className="mt-2 flex flex-col gap-1.5">
        {decision.members.map((m) => (
          <div key={m.member} className="border-l border-blood/40 pl-2 text-sm">
            <div className="flex flex-wrap items-baseline gap-2 font-mono text-xs">
              <span className="text-bone">{m.member}</span>
              <span className="text-fog">{m.family} family · {(m.ms / 1000).toFixed(1)}s</span>
              {m.vote ? (
                <>
                  <span className={`uppercase ${VOTE_CLS[m.vote.vote]}`}>{m.vote.vote}</span>
                  {m.vote.unsafe && <span className="border border-ember px-1 uppercase text-ember">unsafe</span>}
                </>
              ) : (
                <span className="text-fog">dropped: {m.error}</span>
              )}
            </div>
            {m.vote && <div className="text-bone/85">{m.vote.reason}</div>}
            {m.vote && m.vote.evidence_ids.length > 0 && (
              <div className="font-mono text-xs text-moon/80">cites {m.vote.evidence_ids.join(", ")}</div>
            )}
            {m.dropped_ids.length > 0 && (
              <div className="font-mono text-xs text-ember/80">made-up IDs removed by code: {m.dropped_ids.join(", ")}</div>
            )}
          </div>
        ))}
      </div>
    </Panel>
  );
}

const LABEL: Record<string, string> = {
  approve: "Approve",
  reject: "Reject",
  acknowledge: "Acknowledge",
  fix_manually: "I'll fix it myself",
  allow_test_edits: "Let the agent edit test files (this job only)",
  rerun_now: "Rerun the real run now",
  simulate_on_fork: "Simulate a rerun on the bot's fork",
  rerun_myself: "I'll rerun it myself on GitHub",
  resume: "Resume",
  stop: "Stop",
  retry: "Reject and try again",
};

function optionLabel(o: string, p: ProposedAction): string {
  if (o === "approve" && p.kind === "fix_plan") return "Approve plan";
  if (o === "approve" && p.kind === "patch") return "Push this patch";
  const pt = p.restore_points?.find((x) => x.choice === o);
  if (pt) return `↺ Restore to ${pt.n === 0 ? "the failing commit" : `attempt ${pt.n}`} and resume`;
  return LABEL[o] ?? o;
}

export function ApprovalCard({
  proposal,
  pending,
  onDecide,
}: {
  proposal: ProposedAction;
  pending: boolean;
  onDecide: (choice: string, note?: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const canRetry = proposal.options.includes("retry");
  return (
    <Panel className={pending ? "border-lantern/70 shadow-[0_0_28px_#f2b5442a]" : "opacity-60"}>
      <div className="text-sm font-semibold text-lantern">{pending ? "Needs your approval" : "Proposal"}</div>
      <div className="mt-1 font-bold text-bone">{proposal.title}</div>
      <p className="mt-1 text-sm text-bone/90">{proposal.detail}</p>
      {proposal.plan && <PlanBlock plan={proposal.plan} />}
      {proposal.diff && <DiffView diff={proposal.diff} />}
      {proposal.panel && proposal.panel.outcome !== "skipped" && (
        <p className={`mt-2 border-l-2 pl-2 text-xs ${proposal.panel.outcome === "pass" ? "border-moss text-moss" : "border-lantern text-lantern"}`}>
          {OUTCOME[proposal.panel.outcome].text}: {proposal.panel.reason}
          {proposal.panel.outcome !== "pass" && " The panel did not pass this, so it's your call."}
        </p>
      )}
      {pending && canRetry && (
        <label className="mt-3 block text-xs text-fog">
          Why not? The fixer gets this with &ldquo;Reject and try again&rdquo; (optional).
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder="e.g. keep the change inside calc.py"
            className="mt-1 block w-full rounded-md border border-line bg-void px-2 py-1 text-sm text-bone placeholder:text-fog/60 focus:border-lantern focus:outline-none"
          />
        </label>
      )}
      {pending && (
        <div className="mt-3 flex flex-wrap gap-2">
          {proposal.options.map((o) => (
            <button
              key={o}
              disabled={busy !== null}
              onClick={async () => {
                setBusy(o);
                await onDecide(o, o === "retry" && note.trim() ? note.trim() : undefined);
                setBusy(null);
              }}
              className={`rounded-md border px-3 py-1.5 text-sm transition disabled:opacity-50 ${
                o === "reject" || o === "stop"
                  ? "border-ember text-ember hover:bg-ember/15"
                  : "border-lantern text-lantern hover:bg-lantern/15"
              }`}
            >
              {busy === o ? "…" : optionLabel(o, proposal)}
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- fix loop

export function PlanBlock({ plan }: { plan: FixPlan }) {
  return (
    <div className="mt-2 border-l-2 border-blood/60 pl-3 text-sm">
      <div className="text-sm font-semibold text-fog">Fix plan</div>
      <p className="mt-1 text-bone">{plan.summary}</p>
      {plan.steps.length > 0 && (
        <ol className="mt-1 list-decimal pl-5 text-bone/90">
          {plan.steps.map((st, i) => (
            <li key={i}>{st}</li>
          ))}
        </ol>
      )}
      <p className="mt-1 font-mono text-xs text-fog">
        files: {plan.files.join(", ") || "none"}{" "}
        <span title="Code checks that the patch touches only these files; anything else needs your OK.">ⓘ</span>
      </p>
      {plan.risks && (
        <p className="mt-1 text-xs text-lantern">
          <span className="text-fog">risk: </span>
          {plan.risks}
        </p>
      )}
    </div>
  );
}

export function DiffView({ diff, open: startOpen = true }: { diff: string; open?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const lines = diff.replace(/\n$/, "").split("\n");
  return (
    <div className="mt-2">
      <button onClick={() => setOpen(!open)} className="font-mono text-xs text-moon hover:underline">
        {open ? "▾" : "▸"} diff ({lines.filter((l) => /^[+-][^+-]/.test(l)).length} changed lines)
      </button>
      {open && (
        <pre className="mt-1 max-h-96 overflow-auto bg-void/80 p-2 font-mono text-xs leading-relaxed">
          {lines.map((l, i) => (
            <div
              key={i}
              className={
                l.startsWith("+++") || l.startsWith("---")
                  ? "text-fog"
                  : l.startsWith("+")
                    ? "bg-moss/10 text-moss"
                    : l.startsWith("-")
                      ? "bg-ember/10 text-ember"
                      : l.startsWith("@@")
                        ? "text-lantern/80"
                        : "text-bone/80"
              }
            >
              {l || " "}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

export function FixPlanCard({ plan }: { plan: FixPlan }) {
  return (
    <Panel>
      <div className="text-sm font-semibold text-fog">Drafted for your approval</div>
      <PlanBlock plan={plan} />
    </Panel>
  );
}

export function FixAttemptCard({ ev }: { ev: Extract<JobEvent, { type: "fix_attempt" }> }) {
  return (
    <Panel className={ev.ok ? "" : "border-ember/60"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-fog">Fix attempt {ev.n}</span>
        <span className={`font-mono text-xs ${ev.ok ? "text-moss" : "text-ember"}`}>
          {ev.ok ? "edits applied by code" : "edits rejected by code"}
        </span>
      </div>
      {ev.text && <p className="mt-1 text-sm text-bone/90">{ev.text}</p>}
      {ev.diff && <DiffView diff={ev.diff} />}
    </Panel>
  );
}

export function PolicyLine({ ev }: { ev: Extract<JobEvent, { type: "policy" }> }) {
  const clear = !ev.blocked.length && !ev.needs_approval.length;
  return (
    <div className={`font-mono text-sm ${ev.blocked.length ? "text-ember" : clear ? "text-moss" : "text-lantern"}`}>
      {ev.blocked.length ? "✗ Policy gate blocked this patch" : clear ? "✓ Policy gate: clear to push" : "! Policy gate: needs your OK"}
      {[...ev.blocked, ...ev.needs_approval].map((r, i) => (
        <div key={i} className="pl-4 text-xs text-fog">
          {r}
        </div>
      ))}
    </div>
  );
}

export function SandboxPushLine({ ev }: { ev: Extract<JobEvent, { type: "sandbox_push" }> }) {
  return (
    <div className="text-sm text-moon">
      ↑ attempt {ev.n} pushed as{" "}
      <a href={ev.commit_url} target="_blank" rel="noreferrer" className="underline hover:text-bone">
        {ev.sha.slice(0, 7)}
      </a>{" "}
      ·{" "}
      <a href={ev.run_url} target="_blank" rel="noreferrer" className="underline hover:text-bone">
        CI run
      </a>
    </div>
  );
}

function stepIcon(s: { status: string | null; conclusion: string | null }) {
  if (s.status !== "completed") return s.status === "in_progress" ? <span className="animate-pulse text-moon">◉</span> : <span className="text-fog/60">○</span>;
  if (s.conclusion === "success") return <span className="text-moss">✓</span>;
  if (s.conclusion === "skipped") return <span className="text-fog">–</span>;
  return <span className="text-ember">✗</span>;
}

function mmss(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function CiWaitCard({ ev, live }: { ev: Extract<JobEvent, { type: "ci_wait" }>; live: boolean }) {
  return (
    <Panel className={live ? "border-moon/60" : "opacity-70"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-moon">
          {live ? <span className="animate-pulse">Waiting for CI</span> : "CI run"}
        </span>
        <span className="font-mono text-xs text-bone">
          {ev.stage === "rerun" ? ev.label : `attempt ${ev.n} of ${ev.max}`}
        </span>
        <span className="font-mono text-xs text-fog">{mmss(ev.elapsed_s)} elapsed</span>
        <a href={ev.run_url} target="_blank" rel="noreferrer" className="font-mono text-xs text-moon underline">
          open on GitHub ↗
        </a>
      </div>
      <div className="mt-2 flex flex-col gap-1">
        {ev.jobs.length === 0 && <div className="font-mono text-xs text-fog">GitHub is queueing the run…</div>}
        {ev.jobs.map((j: CiJob) => (
          <div key={j.name} className="font-mono text-xs">
            <div className="text-bone">
              {stepIcon(j)} job {j.name}
            </div>
            {j.steps.map((st) => (
              <div key={st.name} className="pl-4 text-bone/80">
                {stepIcon(st)} {st.name}
              </div>
            ))}
          </div>
        ))}
      </div>
      {ev.budget && (
      <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs">
        {[
          ["time left", mmss(ev.budget.time_left_s)],
          ["tokens left", ev.budget.tokens_left.toLocaleString()],
          ["attempts left", String(ev.budget.attempts_left)],
        ].map(([k, v]) => (
          <div key={k} className="border border-blood/25 px-2 py-1">
            <div className="text-bone">{v}</div>
            <div className="text-fog">{k}</div>
          </div>
        ))}
      </div>
      )}
    </Panel>
  );
}

export function CiResultCard({ ev }: { ev: Extract<JobEvent, { type: "ci_result" }> }) {
  return (
    <Panel className={ev.passed ? "border-moss/60" : "border-ember/60"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`border px-2 py-0.5 text-sm font-semibold rounded ${ev.passed ? "border-moss text-moss" : "border-ember text-ember"}`}>
          {ev.passed ? "CI passed" : "CI failed"}
        </span>
        <span className="font-mono text-xs text-fog">{ev.stage === "rerun" ? ev.label : `attempt ${ev.n}`}</span>
        <a href={ev.run_url} target="_blank" rel="noreferrer" className="font-mono text-xs text-moon underline">
          run ↗
        </a>
      </div>
      {!ev.passed && <p className="mt-1 text-sm text-bone/90">{ev.result}</p>}
      {ev.excerpt && (
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap bg-void/80 p-2 font-mono text-xs text-bone/80">
          {ev.excerpt}
        </pre>
      )}
      {ev.fingerprint && <p className="mt-1 font-mono text-xs text-fog">error fingerprint {ev.fingerprint.slice(0, 12)}</p>}
    </Panel>
  );
}

const FIX_STATUS: Record<string, { text: string; cls: string }> = {
  passed: { text: "Fixed in the sandbox", cls: "border-moss text-moss" },
  stopped: { text: "Stopped", cls: "border-lantern text-lantern" },
  rejected: { text: "Rejected by you", cls: "border-fog text-fog" },
  error: { text: "Error", cls: "border-ember text-ember" },
};

export function FixResultCard({ ev }: { ev: Extract<JobEvent, { type: "fix_result" }> }) {
  const st = FIX_STATUS[ev.status] ?? FIX_STATUS.error;
  return (
    <Panel className={ev.status === "passed" ? "border-moss/70 shadow-[0_0_28px_#8fbf8a1f]" : "border-blood/70"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-fog">Fix result</span>
        <span className={`border px-2 py-0.5 text-sm font-semibold rounded ${st.cls}`}>{st.text}</span>
        <span className="font-mono text-xs text-fog">
          {ev.attempts.length} attempt{ev.attempts.length === 1 ? "" : "s"}
        </span>
      </div>
      {ev.reason && <p className="mt-1 text-sm text-bone/90">{ev.reason}</p>}
      <ol className="mt-2 flex flex-col gap-1 font-mono text-xs">
        {ev.attempts.map((a) => (
          <li key={a.n} className="flex flex-wrap gap-2">
            <span className={a.passed ? "text-moss" : "text-ember"}>{a.passed ? "✓" : "✗"}</span>
            <span className="text-bone">#{a.n}</span>
            <span className="text-bone/80">
              {a.note || a.result}
              {a.review?.length ? <span className="block text-lantern/90">rejected: {a.review.join(" · ")}</span> : null}
            </span>
            {a.run_url && (
              <a href={a.run_url} target="_blank" rel="noreferrer" className="text-moon underline">
                CI ↗
              </a>
            )}
          </li>
        ))}
      </ol>
      {ev.diff && <DiffView diff={ev.diff} open={false} />}
      <div className="mt-3 flex flex-wrap gap-2">
        {ev.compare_url && (
          <a
            href={ev.compare_url}
            target="_blank"
            rel="noreferrer"
            className="border border-moss px-3 py-1 text-sm text-moss hover:bg-moss/15"
          >
            Open compare view ↗ (you open the PR)
          </a>
        )}
        {ev.branch_url && (
          <a
            href={ev.branch_url}
            target="_blank"
            rel="noreferrer"
            className="border border-fog/40 px-3 py-1 text-sm text-fog hover:text-bone"
          >
            Sandbox branch ↗
          </a>
        )}
      </div>
      {ev.compare_url && (
        <p className="mt-2 text-xs text-fog">We never open PRs on your repo. The link above shows the fix against your branch.</p>
      )}
    </Panel>
  );
}

export function RerunResultCard({ ev }: { ev: Extract<JobEvent, { type: "rerun_result" }> }) {
  return (
    <Panel className={ev.passed ? "border-moss/60" : "border-ember/60"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`border px-2 py-0.5 text-sm font-semibold rounded ${ev.passed ? "border-moss text-moss" : "border-ember text-ember"}`}>
          {ev.passed ? "Rerun passed" : "Rerun failed"}
        </span>
        {ev.passed && ev.confidence !== ev.old_confidence && (
          <span className="font-mono text-xs text-moss">
            confidence {ev.old_confidence} → {ev.confidence}
          </span>
        )}
        <span className="font-mono text-xs text-fog">new evidence {ev.evidence_id}</span>
      </div>
      <p className="mt-1 text-sm text-bone/90">{ev.text}</p>
      <div className="mt-1 flex flex-col gap-0.5 font-mono text-xs">
        {ev.runs.map((r, i) => (
          <a key={i} href={r.run_url} target="_blank" rel="noreferrer" className="text-moon underline">
            {r.label}: {r.conclusion ?? "?"} ↗
          </a>
        ))}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- failure memory

const OUTCOME_LABEL: Record<string, string> = {
  unconfirmed: "no outcome recorded",
  rerun_passed: "rerun passed",
  rerun_failed: "rerun failed, verdict revised",
  fix_passed: "sandbox fix passed",
  fix_failed: "fix loop gave up",
  rejected: "user rejected the action",
};

export function MemoryCard({ matches }: { matches: MemoryMatch[] }) {
  return (
    <Panel className="border-moon/50">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-moon">Seen before</span>
        <span className="font-mono text-xs text-fog">failure memory · same repo, same error fingerprint</span>
      </div>
      <ul className="mt-2 flex flex-col gap-1.5">
        {matches.map((m, i) => (
          <li key={i} className="border-l border-moon/40 pl-2 text-sm">
            <div className="flex flex-wrap items-baseline gap-2 font-mono text-xs">
              <span className="text-fog">{m.age} earlier</span>
              <span className={`border px-1 rounded ${CAT_STYLE[m.verdict] ?? CAT_STYLE.inconclusive}`}>{m.verdict}</span>
              <span className="text-fog">{m.confidence}</span>
              <span className={m.confirmed ? "text-moss" : "text-fog"}>
                {m.confirmed ? "✓ " : ""}
                {OUTCOME_LABEL[m.outcome] ?? m.outcome}
              </span>
              <a href={m.run_url} target="_blank" rel="noreferrer" className="text-moon underline">
                run ↗
              </a>
            </div>
            <div className="text-bone/85">{m.summary}</div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-fog">A hint for the investigator, never proof: the verdict still needs evidence from this run.</p>
    </Panel>
  );
}
