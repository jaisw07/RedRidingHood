"use client";

import { useState } from "react";
import type { Confidence, Evidence, JobEvent, PanelDecision, ProposedAction, Verdict } from "@/lib/types";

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

export function PanelCard({ decision, warning }: { decision: PanelDecision; warning?: string | null }) {
  const o = OUTCOME[decision.outcome];
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-widest text-fog">reviewer panel</span>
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
};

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
                o === "reject"
                  ? "border-ember text-ember hover:bg-ember/15"
                  : "border-cyan text-cyan hover:bg-cyan/15"
              }`}
            >
              {busy === o ? "…" : (LABEL[o] ?? o)}
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}
