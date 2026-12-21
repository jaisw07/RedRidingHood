"use client";

import type { Derived, NodeId, NodeState } from "@/lib/derive";
import type { JobEvent, JobStatus } from "@/lib/types";
import { Markdown } from "./Markdown";
import { RepoMapCard } from "./RepoMap";
import {
  ApprovalCard,
  CiResultCard,
  CiWaitCard,
  FixAttemptCard,
  FixPlanCard,
  FixResultCard,
  MemoryCard,
  Panel,
  PanelCard,
  PolicyLine,
  RerunResultCard,
  SandboxPushLine,
  ToolCard,
  type ToolPair,
  VerdictCard,
} from "./cards";

// ------------------------------------------------------------------ sections

interface Phase {
  key: string;
  title: string;
  who: string;
}

const FIX_NODES = new Set<NodeId>(["fixer", "policy", "sandbox", "review_patch"]);

function phaseOf(node: NodeId, attempt: number, ev: JobEvent): Phase {
  switch (node) {
    case "intake":
      return { key: "intake", title: "Fetching the run", who: "code" };
    case "log_analyst":
    case "repo_mapper":
      return { key: "recon", title: "Reading the log and the repo", who: "log analyst and repo mapper, side by side" };
    case "investigator":
    case "tools":
      return { key: "investigate", title: "Investigation", who: "main model with read-only tools" };
    case "verdict":
    case "gate":
      return { key: "verdict", title: "Verdict", who: "main model, checked by the evidence gate" };
    case "planner":
      return { key: "plan", title: "Fix plan", who: "main model" };
    case "panel":
      return { key: "panel", title: "Reviewer panel", who: "independent models, counted by code" };
    case "approval":
      return { key: "approval", title: "Your call", who: "you" };
    case "finish":
      return { key: "finish", title: "Result", who: "code" };
    case "execute":
      return {
        key: "execute",
        title: ev.type === "step" && ev.node === "rerun" ? "Rerun to confirm" : "Next action",
        who: "executor, after your approval",
      };
    default:
      if (FIX_NODES.has(node)) {
        return node === "review_patch"
          ? { key: "review_patch", title: "Patch review", who: "reviewer panel on the final patch" }
          : { key: `fix-${attempt}`, title: `Fix attempt ${attempt}`, who: "fixer, policy gate, bot fork CI" };
      }
      return { key: node, title: node, who: "" };
  }
}

type Item = { kind: "tool"; key: string; pair: ToolPair } | { kind: "event"; key: string; ev: JobEvent };

export interface Section extends Phase {
  id: string; // DOM id, unique per section
  nodes: Set<NodeId>;
  items: Item[];
  start?: number;
}

/** Split the flat event log into phases: a new section each time the agent moves to another phase. */
export function sections(events: JobEvent[], d: Derived): Section[] {
  const out: Section[] = [];
  const pairs = new Map<string, ToolPair>();
  // CI heartbeats arrive every poll: keep only the newest one per attempt.
  const lastWait = new Map<string, number | undefined>();
  for (const ev of events) if (ev.type === "ci_wait") lastWait.set(`${ev.stage ?? "fix"}-${ev.n}`, ev.seq);
  let attempt = 1;

  events.forEach((ev, i) => {
    if (ev.type === "status" || ev.type === "heartbeat" || ev.type === "end") return;
    if (ev.type === "ci_wait" && lastWait.get(`${ev.stage ?? "fix"}-${ev.n}`) !== ev.seq) return;
    if (ev.type === "tool_result") {
      const pair = pairs.get(ev.id);
      if (pair) pair.result = ev;
      return;
    }
    const node = d.nodes[i] ?? "intake";
    // A new fix attempt starts when the fixer says so.
    if (ev.type === "step" && ev.node === "fixer") {
      const m = /attempt (\d+)/.exec(ev.text);
      if (m) attempt = Number(m[1]);
    }
    if (ev.type === "fix_attempt") attempt = ev.n;
    const ph = phaseOf(node, attempt, ev);
    let sec = out[out.length - 1];
    // Pause, mode and error notes belong to whatever is happening now.
    const sticky = ev.type === "mode" || ev.type === "pause_requested" || ev.type === "error" || ev.type === "stopped";
    if (!sec || (sec.key !== ph.key && !sticky)) {
      sec = { ...ph, id: `sec-${out.length}`, nodes: new Set(), items: [], start: ev.ts };
      out.push(sec);
    }
    sec.nodes.add(node);
    if (ev.type === "tool_call") {
      const pair: ToolPair = { call: ev };
      pairs.set(ev.id, pair);
      sec.items.push({ kind: "tool", key: `t-${ev.id}-${ev.seq}`, pair });
    } else {
      sec.items.push({ kind: "event", key: `e-${ev.seq ?? i}`, ev });
    }
  });
  return out;
}

// ------------------------------------------------------------------ rendering

const RANK: NodeState[] = ["pending", "done", "warn", "fail"];

function tone(sec: Section, d: Derived, live: boolean, waiting: boolean) {
  if (waiting) return { bar: "bg-lantern", text: "text-lantern", label: "waiting for you" };
  if (live) return { bar: "bg-moon", text: "text-moon", label: "live" };
  let worst: NodeState = "done";
  for (const n of sec.nodes) {
    const s = d.state[n];
    if (RANK.indexOf(s) > RANK.indexOf(worst)) worst = s;
  }
  if (worst === "fail") return { bar: "bg-ember", text: "text-ember", label: "" };
  if (worst === "warn") return { bar: "bg-lantern/80", text: "text-lantern", label: "" };
  return { bar: "bg-moss/60", text: "text-moss", label: "" };
}

function dur(s: number) {
  if (s < 60) return `${Math.round(s)}s`;
  return `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, "0")}s`;
}

export function Log({
  events,
  d,
  status,
  now,
  onDecide,
  suspects = [],
}: {
  events: JobEvent[];
  d: Derived;
  status: JobStatus | null;
  now: number;
  onDecide: (choice: string, note?: string) => void;
  suspects?: string[];
}) {
  const secs = sections(events, d);
  const lastApproval = [...events].reverse().find((e) => e.type === "approval_required");
  const panelEv = events.find((e) => e.type === "panel" && e.stage !== "patch");
  const cappedTo = panelEv && panelEv.type === "panel" ? (panelEv.confidence_capped ?? null) : null;
  const ciDone = new Set(events.flatMap((e) => (e.type === "ci_result" ? [`${e.stage ?? "fix"}-${e.n}`] : [])));
  const running = status === "running" || status === "queued";
  const decided = lastApproval && events.some((e) => e.type === "decision" && (e.seq ?? 0) > (lastApproval.seq ?? 0));
  const lastTs = [...events].reverse().find((e) => e.ts)?.ts;

  const render = (it: Item) => {
    if (it.kind === "tool") return <ToolCard key={it.key} pair={it.pair} />;
    const ev = it.ev;
    switch (ev.type) {
      case "step":
        return (
          <div key={it.key} className="flex items-center gap-2 text-sm text-fog">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-fog/60" />
            {ev.text}
          </div>
        );
      case "analyst":
      case "thought":
        return (
          <Panel key={it.key}>
            <div className="text-sm font-semibold text-fog">{ev.type === "analyst" ? "Log analyst" : "Investigator"}</div>
            <Markdown className="mt-1 text-bone/95" text={ev.text ?? ""} />
          </Panel>
        );
      case "warning":
        return (
          <div key={it.key} className="border-l-2 border-lantern pl-3 text-sm text-lantern">
            {ev.text}
          </div>
        );
      case "gate":
        return (
          <div key={it.key} className={`text-sm ${ev.ok ? "text-moss" : "text-ember"}`}>
            {ev.ok ? "✓" : "✕"} {ev.text}
            {ev.errors?.map((e, i) => (
              <div key={i} className="pl-5 text-fog">
                {e}
              </div>
            ))}
          </div>
        );
      case "memory":
        return <MemoryCard key={it.key} matches={ev.matches} />;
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
          <div key={it.key} className="text-sm text-moon">
            ↺ Sandbox branch reset to {ev.label}{" "}
            <a href={ev.commit_url} target="_blank" rel="noreferrer" className="font-mono underline">
              {ev.sha.slice(0, 7)}
            </a>
          </div>
        );
      case "mode":
        return (
          <div key={it.key} className="text-sm text-fog">
            Approval mode is now “{ev.approval_mode === "each_push" ? "approve each push" : "approve the plan only"}”, from the next push.
          </div>
        );
      case "retry":
        return (
          <Panel key={it.key} className="border-moon/50">
            <div className="text-sm font-semibold text-moon">↻ A retry from the start</div>
            {ev.previous && (
              <div className="mt-1 text-sm text-bone/90">
                The earlier hunt said <span className="font-semibold">{ev.previous.category.replaceAll("_", " ")}</span> (
                {ev.previous.confidence} confidence): {ev.previous.summary}
              </div>
            )}
            <div className="mt-1 text-sm text-bone/90">
              {ev.note ? (
                <>
                  Your note: <span className="italic">“{ev.note}”</span>
                </>
              ) : (
                <span className="text-fog">No note: a clean rerun.</span>
              )}
            </div>
          </Panel>
        );
      case "pause_requested":
        return (
          <div key={it.key} className="text-sm text-lantern">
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
          <div key={it.key} className="text-sm text-moon">
            You chose: {ev.choice.replaceAll("_", " ")}
            {ev.note ? ` (${ev.note})` : ""}
          </div>
        );
      case "error":
        return (
          <Panel key={it.key} className="border-ember/70">
            <span className="font-mono text-ember">{ev.code}</span> <span className="text-bone/95">{ev.text}</span>
          </Panel>
        );
      case "stopped":
      case "done":
        return (
          <div key={it.key} className="text-sm text-fog">
            ■ {ev.text}
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <ol className="flex flex-col">
      {secs.map((sec, i) => {
        const isLast = i === secs.length - 1;
        const waiting = isLast && status === "waiting_approval";
        const live = isLast && running;
        const t = tone(sec, d, live, waiting);
        const end = secs[i + 1]?.start ?? (live || waiting ? now / 1000 : lastTs);
        const took = sec.start && end ? Math.max(0, end - sec.start) : null;
        return (
          <li key={sec.id} id={sec.id} data-nodes={[...sec.nodes].join(" ")} className="section-in relative scroll-mt-4 pb-8">
            {/* the trail continues between sections */}
            {!isLast && <span aria-hidden className="absolute bottom-0 left-[11px] top-9 w-px bg-line" />}
            <header className="flex items-center gap-3">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold text-void ${t.bar} ${live ? "rail-live" : waiting ? "rail-wait" : ""}`}
              >
                {i + 1}
              </span>
              <h3 className="text-xl font-semibold text-bone">{sec.title}</h3>
              {t.label && <span className={`text-sm ${t.text}`}>{t.label}</span>}
              <span className="ml-auto shrink-0 text-sm text-fog">
                {sec.who}
                {took !== null && <span className="ml-3 font-mono text-bone/70">{dur(took)}</span>}
              </span>
            </header>
            <div className="mt-3 flex flex-col gap-3 pl-9">{sec.items.map(render)}</div>
          </li>
        );
      })}
    </ol>
  );
}
