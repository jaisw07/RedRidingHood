"use client";

import type { JobEvent, JobStatus } from "@/lib/types";
import { RepoMapCard } from "./RepoMap";
import {
  ApprovalCard,
  CiResultCard,
  CiWaitCard,
  FixAttemptCard,
  FixPlanCard,
  FixResultCard,
  Panel,
  PanelCard,
  PolicyLine,
  RerunResultCard,
  SandboxPushLine,
  ToolCard,
  type ToolPair,
  VerdictCard,
} from "./cards";

type Item =
  | { kind: "tool"; key: string; pair: ToolPair }
  | { kind: "event"; key: string; ev: JobEvent };

function group(events: JobEvent[]): Item[] {
  const items: Item[] = [];
  const byId = new Map<string, ToolPair>();
  // CI heartbeats arrive every poll: keep only the newest one per attempt.
  const lastWait = new Map<string, number | undefined>();
  for (const ev of events) if (ev.type === "ci_wait") lastWait.set(`${ev.stage ?? "fix"}-${ev.n}`, ev.seq);
  for (const ev of events) {
    if (ev.type === "ci_wait" && lastWait.get(`${ev.stage ?? "fix"}-${ev.n}`) !== ev.seq) continue;
    if (ev.type === "tool_call") {
      const pair: ToolPair = { call: ev };
      byId.set(ev.id, pair);
      items.push({ kind: "tool", key: `t-${ev.id}-${ev.seq}`, pair });
    } else if (ev.type === "tool_result") {
      const pair = byId.get(ev.id);
      if (pair) pair.result = ev;
    } else if (ev.type !== "status" && ev.type !== "heartbeat") {
      items.push({ kind: "event", key: `e-${ev.seq}`, ev });
    }
  }
  return items;
}

export function Timeline({
  events,
  status,
  onDecide,
  suspects = [],
}: {
  events: JobEvent[];
  status: JobStatus | null;
  onDecide: (choice: string) => void;
  suspects?: string[];
}) {
  const items = group(events);
  const lastApproval = [...events].reverse().find((e) => e.type === "approval_required");
  const panelEv = events.find((e) => e.type === "panel" && e.stage !== "patch");
  const cappedTo = panelEv && panelEv.type === "panel" ? (panelEv.confidence_capped ?? null) : null;
  const ciDone = new Set(events.flatMap((e) => (e.type === "ci_result" ? [`${e.stage ?? "fix"}-${e.n}`] : [])));
  const running = status === "running" || status === "queued";
  const decided = lastApproval && events.some((e) => e.type === "decision" && (e.seq ?? 0) > (lastApproval.seq ?? 0));

  return (
    <div className="flex flex-col gap-2">
      {items.map((it) => {
        if (it.kind === "tool") return <ToolCard key={it.key} pair={it.pair} />;
        const ev = it.ev;
        switch (ev.type) {
          case "step":
            return (
              <div key={it.key} className="flex items-center gap-2 pt-2 font-mono text-xs uppercase tracking-widest text-fog">
                <span className="h-px w-4 bg-blood" />
                {ev.text}
              </div>
            );
          case "analyst":
          case "thought":
            return (
              <Panel key={it.key} className="border-fog/20">
                <div className="text-xs uppercase tracking-widest text-fog">
                  {ev.type === "analyst" ? "log analyst" : "investigator"}
                </div>
                <div className="mt-1 whitespace-pre-wrap text-sm text-bone/95">{ev.text}</div>
              </Panel>
            );
          case "warning":
            return (
              <div key={it.key} className="border-l-2 border-amber-300 pl-2 text-sm text-amber-200">
                {ev.text}
              </div>
            );
          case "gate":
            return (
              <div key={it.key} className={`font-mono text-sm ${ev.ok ? "text-cyan" : "text-ember"}`}>
                {ev.ok ? "✓" : "✗"} {ev.text}
                {ev.errors?.map((e, i) => (
                  <div key={i} className="pl-4 text-xs text-fog">
                    {e}
                  </div>
                ))}
              </div>
            );
          case "repo_map":
            return <RepoMapCard key={it.key} map={ev} suspects={suspects} />;
          case "verdict":
            return <VerdictCard key={it.key} verdict={ev.verdict} cited={ev.cited} cappedTo={cappedTo} />;
          case "panel":
            return <PanelCard key={it.key} decision={ev.decision} warning={ev.warning} stage={ev.stage} />;
          case "fix_plan":
            return <FixPlanCard key={it.key} plan={ev.plan} />;
          case "fix_attempt":
            return <FixAttemptCard key={it.key} ev={ev} />;
          case "policy":
            return <PolicyLine key={it.key} ev={ev} />;
          case "sandbox_push":
            return <SandboxPushLine key={it.key} ev={ev} />;
          case "ci_wait":
            return <CiWaitCard key={it.key} ev={ev} live={running && !ciDone.has(`${ev.stage ?? "fix"}-${ev.n}`)} />;
          case "ci_result":
            return <CiResultCard key={it.key} ev={ev} />;
          case "fix_result":
            return <FixResultCard key={it.key} ev={ev} />;
          case "rerun_result":
            return <RerunResultCard key={it.key} ev={ev} />;
          case "restored":
            return (
              <div key={it.key} className="font-mono text-sm text-cyan">
                ↺ sandbox branch reset to {ev.label}{" "}
                <a href={ev.commit_url} target="_blank" rel="noreferrer" className="underline">
                  {ev.sha.slice(0, 7)} ↗
                </a>
              </div>
            );
          case "mode":
            return (
              <div key={it.key} className="font-mono text-sm text-fog">
                ⇄ approval mode now: {ev.approval_mode === "each_push" ? "approve each push" : "approve plan only"} (from the next push)
              </div>
            );
          case "pause_requested":
            return (
              <div key={it.key} className="font-mono text-sm text-amber-200">
                ❚❚ {ev.text}
              </div>
            );
          case "approval_required":
            return (
              <ApprovalCard
                key={it.key}
                proposal={ev.proposal}
                pending={ev === lastApproval && !decided && status === "waiting_approval"}
                onDecide={onDecide}
              />
            );
          case "decision":
            return (
              <div key={it.key} className="font-mono text-sm text-cyan">
                → you chose: {ev.choice}
                {ev.note ? ` (${ev.note})` : ""}
              </div>
            );
          case "error":
            return (
              <Panel key={it.key} className="border-ember">
                <span className="font-mono text-ember">{ev.code}</span> <span className="text-bone/95">{ev.text}</span>
              </Panel>
            );
          case "stopped":
          case "done":
            return (
              <div key={it.key} className="font-mono text-sm text-fog">
                ■ {ev.text}
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
