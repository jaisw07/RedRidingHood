"use client";

import { useState } from "react";
import type { CiJob, Confidence, Evidence, FixPlan, JobEvent, PanelDecision, ProposedAction, Verdict } from "@/lib/types";

const CAT_STYLE: Record<string, string> = {
  regression: "text-ember border-ember",
  dependency: "text-amber-300 border-amber-300",
  flaky: "text-cyan border-cyan",
  infra: "text-cyan border-cyan",
  pre_existing: "text-fog border-fog",
  test_issue: "text-amber-300 border-amber-300",
  inconclusive: "text-fog border-fog",
};

export function Panel({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`border border-blood/30 bg-night/85 p-3 backdrop-blur-sm ${className}`}>{children}</div>;
}

export function EvidenceChip({ ev }: { ev: Evidence }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1">
      <button
        onClick={() => setOpen(!open)}
        className="font-mono text-xs text-cyan hover:underline"
        title="Server-issued evidence ID. Click to see the exact text."
      >
        {open ? "▾" : "▸"} {ev.id} <span className="text-fog">[{ev.kind}] {ev.source}</span>
      </button>
      {open && (
        <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap border-l-2 border-cyan/40 bg-void/80 p-2 font-mono text-xs leading-relaxed text-bone/90">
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
          <span className="animate-pulse text-cyan">running…</span>
        ) : (
          <span className={result.ok ? "text-cyan" : "text-ember"}>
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
    <Panel className="border-blood/70 shadow-[0_0_24px_#d10a2e33]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-widest text-fog">verdict</span>
        <span className={`border px-2 py-0.5 font-mono text-sm uppercase ${CAT_STYLE[verdict.category]}`}>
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
          <div className="text-xs uppercase tracking-widest text-fog">evidence ({cited.length})</div>
          {cited.map((ev) => (
            <EvidenceChip key={ev.id} ev={ev} />
          ))}
        </div>
      )}
    </Panel>
  );
}

const OUTCOME: Record<string, { text: string; cls: string }> = {
  pass: { text: "panel passed", cls: "text-cyan border-cyan" },
  veto: { text: "safety veto", cls: "text-ember border-ember" },
  split: { text: "split vote", cls: "text-amber-300 border-amber-300" },
  inconclusive: { text: "panel inconclusive", cls: "text-fog border-fog" },
  skipped: { text: "panel skipped", cls: "text-fog border-fog" },
};

const VOTE_CLS: Record<string, string> = { approve: "text-cyan", reject: "text-ember", unsure: "text-amber-300" };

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
        <span className="text-xs uppercase tracking-widest text-fog">
          {stage === "patch" ? "reviewer panel · final patch" : "reviewer panel"}
        </span>
        <span className={`border px-2 py-0.5 font-mono text-sm uppercase ${o.cls}`}>{o.text}</span>
        {decision.outcome !== "skipped" && (
          <span className="font-mono text-xs text-fog">
            {decision.approve} approve · {decision.reject} reject · {decision.unsure} unsure · {decision.valid}/
            {decision.size} valid (quorum {decision.quorum})
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-bone/90">{decision.reason}</p>
      {warning && <p className="mt-1 border-l-2 border-amber-300 pl-2 text-xs text-amber-200">{warning}</p>}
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
              <div className="font-mono text-xs text-cyan/80">cites {m.vote.evidence_ids.join(", ")}</div>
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
  onDecide: (choice: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <Panel className={pending ? "border-cyan/70 shadow-[0_0_20px_#22e5ff22]" : "opacity-60"}>
      <div className="text-xs uppercase tracking-widest text-cyan">{pending ? "needs your approval" : "proposal"}</div>
      <div className="mt-1 font-bold text-bone">{proposal.title}</div>
      <p className="mt-1 text-sm text-bone/90">{proposal.detail}</p>
      {proposal.plan && <PlanBlock plan={proposal.plan} />}
      {proposal.diff && <DiffView diff={proposal.diff} />}
      {proposal.panel && proposal.panel.outcome !== "skipped" && (
        <p className={`mt-2 border-l-2 pl-2 text-xs ${proposal.panel.outcome === "pass" ? "border-cyan text-cyan" : "border-amber-300 text-amber-200"}`}>
          {OUTCOME[proposal.panel.outcome].text}: {proposal.panel.reason}
          {proposal.panel.outcome !== "pass" && " The panel did not pass this, so it's your call."}
        </p>
      )}
      {pending && (
        <div className="mt-3 flex flex-wrap gap-2">
          {proposal.options.map((o) => (
            <button
              key={o}
              disabled={busy !== null}
              onClick={async () => {
                setBusy(o);
                await onDecide(o);
                setBusy(null);
              }}
              className={`border px-3 py-1 text-sm transition disabled:opacity-50 ${
                o === "reject" || o === "stop"
                  ? "border-ember text-ember hover:bg-ember/15"
                  : "border-cyan text-cyan hover:bg-cyan/15"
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
      <div className="text-xs uppercase tracking-widest text-fog">fix plan</div>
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
        <p className="mt-1 text-xs text-amber-200">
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
      <button onClick={() => setOpen(!open)} className="font-mono text-xs text-cyan hover:underline">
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
                    ? "bg-cyan/10 text-cyan"
                    : l.startsWith("-")
                      ? "bg-ember/10 text-ember"
                      : l.startsWith("@@")
                        ? "text-amber-200/80"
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
      <div className="text-xs uppercase tracking-widest text-fog">planner · drafted for your approval</div>
      <PlanBlock plan={plan} />
    </Panel>
  );
}

export function FixAttemptCard({ ev }: { ev: Extract<JobEvent, { type: "fix_attempt" }> }) {
  return (
    <Panel className={ev.ok ? "" : "border-ember/60"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-widest text-fog">fix attempt {ev.n}</span>
        <span className={`font-mono text-xs ${ev.ok ? "text-cyan" : "text-ember"}`}>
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
    <div className={`font-mono text-sm ${ev.blocked.length ? "text-ember" : clear ? "text-cyan" : "text-amber-200"}`}>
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
    <div className="font-mono text-sm text-cyan">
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
  if (s.status !== "completed") return s.status === "in_progress" ? <span className="animate-pulse text-cyan">◉</span> : <span className="text-fog/60">○</span>;
  if (s.conclusion === "success") return <span className="text-cyan">✓</span>;
  if (s.conclusion === "skipped") return <span className="text-fog">–</span>;
  return <span className="text-ember">✗</span>;
}

function mmss(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function CiWaitCard({ ev, live }: { ev: Extract<JobEvent, { type: "ci_wait" }>; live: boolean }) {
  return (
    <Panel className={live ? "border-cyan/60" : "opacity-70"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-widest text-cyan">
          {live ? <span className="animate-pulse">waiting for CI</span> : "CI run"}
        </span>
        <span className="font-mono text-xs text-bone">
          {ev.stage === "rerun" ? ev.label : `attempt ${ev.n} of ${ev.max}`}
        </span>
        <span className="font-mono text-xs text-fog">{mmss(ev.elapsed_s)} elapsed</span>
        <a href={ev.run_url} target="_blank" rel="noreferrer" className="font-mono text-xs text-cyan underline">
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
    <Panel className={ev.passed ? "border-cyan/60" : "border-ember/60"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`border px-2 py-0.5 font-mono text-sm uppercase ${ev.passed ? "border-cyan text-cyan" : "border-ember text-ember"}`}>
          {ev.passed ? "CI passed" : "CI failed"}
        </span>
        <span className="font-mono text-xs text-fog">{ev.stage === "rerun" ? ev.label : `attempt ${ev.n}`}</span>
        <a href={ev.run_url} target="_blank" rel="noreferrer" className="font-mono text-xs text-cyan underline">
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
  passed: { text: "fixed in the sandbox", cls: "border-cyan text-cyan" },
  stopped: { text: "stopped", cls: "border-amber-300 text-amber-300" },
  rejected: { text: "rejected by you", cls: "border-fog text-fog" },
  error: { text: "error", cls: "border-ember text-ember" },
};

export function FixResultCard({ ev }: { ev: Extract<JobEvent, { type: "fix_result" }> }) {
  const st = FIX_STATUS[ev.status] ?? FIX_STATUS.error;
  return (
    <Panel className={ev.status === "passed" ? "border-cyan/70 shadow-[0_0_24px_#22e5ff22]" : "border-blood/70"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-widest text-fog">fix result</span>
        <span className={`border px-2 py-0.5 font-mono text-sm uppercase ${st.cls}`}>{st.text}</span>
        <span className="font-mono text-xs text-fog">
          {ev.attempts.length} attempt{ev.attempts.length === 1 ? "" : "s"}
        </span>
      </div>
      {ev.reason && <p className="mt-1 text-sm text-bone/90">{ev.reason}</p>}
      <ol className="mt-2 flex flex-col gap-1 font-mono text-xs">
        {ev.attempts.map((a) => (
          <li key={a.n} className="flex flex-wrap gap-2">
            <span className={a.passed ? "text-cyan" : "text-ember"}>{a.passed ? "✓" : "✗"}</span>
            <span className="text-bone">#{a.n}</span>
            <span className="text-bone/80">{a.note || a.result}</span>
            {a.run_url && (
              <a href={a.run_url} target="_blank" rel="noreferrer" className="text-cyan underline">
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
            className="border border-cyan px-3 py-1 text-sm text-cyan hover:bg-cyan/15"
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
    <Panel className={ev.passed ? "border-cyan/60" : "border-ember/60"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`border px-2 py-0.5 font-mono text-sm uppercase ${ev.passed ? "border-cyan text-cyan" : "border-ember text-ember"}`}>
          {ev.passed ? "rerun passed" : "rerun failed"}
        </span>
        {ev.passed && ev.confidence !== ev.old_confidence && (
          <span className="font-mono text-xs text-cyan">
            confidence {ev.old_confidence} → {ev.confidence}
          </span>
        )}
        <span className="font-mono text-xs text-fog">new evidence {ev.evidence_id}</span>
      </div>
      <p className="mt-1 text-sm text-bone/90">{ev.text}</p>
      <div className="mt-1 flex flex-col gap-0.5 font-mono text-xs">
        {ev.runs.map((r, i) => (
          <a key={i} href={r.run_url} target="_blank" rel="noreferrer" className="text-cyan underline">
            {r.label}: {r.conclusion ?? "?"} ↗
          </a>
        ))}
      </div>
    </Panel>
  );
}
