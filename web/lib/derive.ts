// Map the flat job event log onto the agent graph's nodes (api/app/graph.py).

import type { JobEvent, JobStatus } from "./types";

export type NodeId =
  | "intake"
  | "log_analyst"
  | "repo_mapper"
  | "investigator"
  | "tools"
  | "verdict"
  | "gate"
  | "panel"
  | "approval"
  | "execute";

export type NodeState = "pending" | "active" | "done" | "warn" | "fail" | "waiting";

export interface FlowNode {
  id: NodeId;
  title: string;
  who: string; // which model / code / human runs it
  blurb: string;
}

export const NODES: FlowNode[] = [
  { id: "intake", title: "Intake", who: "code", blurb: "Fetch the run and the failing log" },
  { id: "log_analyst", title: "Log analyst", who: "cheap model", blurb: "Boil the log down to the error" },
  { id: "repo_mapper", title: "Repo mapper", who: "code + cheap", blurb: "Tree, configs, import graph" },
  { id: "investigator", title: "Investigator", who: "main model", blurb: "Decide what to check next" },
  { id: "tools", title: "MCP tools", who: "read-only", blurb: "Logs, diff, files, main branch, deps" },
  { id: "verdict", title: "Verdict", who: "main model", blurb: "Category + confidence + evidence IDs" },
  { id: "gate", title: "Evidence gate", who: "code, no LLM", blurb: "Reject made-up or wrong-kind evidence" },
  { id: "panel", title: "Reviewer panel", who: "3 model families", blurb: "Independent votes; code counts them" },
  { id: "approval", title: "Your call", who: "human", blurb: "Approve or reject the next action" },
  { id: "execute", title: "Executor", who: "code", blurb: "Rerun or sandbox fix (after approval)" },
];

export function nodeOf(ev: JobEvent, current: NodeId): NodeId {
  switch (ev.type) {
    case "step":
      return (ev.node as NodeId) ?? current;
    case "tool_call":
    case "tool_result":
      if (ev.id.startsWith("intake_")) return "intake";
      return ev.id.startsWith("map_") ? "repo_mapper" : "tools";
    case "repo_map":
      return "repo_mapper";
    case "analyst":
      return "log_analyst";
    case "thought":
      return "investigator";
    case "gate":
      return "gate";
    case "verdict":
      return "verdict";
    case "panel":
      return "panel";
    case "approval_required":
    case "decision":
      return "approval";
    default:
      return current;
  }
}

export interface Derived {
  byNode: Record<NodeId, JobEvent[]>;
  state: Record<NodeId, NodeState>;
  current: NodeId | null;
  toolCalls: number;
  evidence: number;
  rounds: number;
}

export function derive(events: JobEvent[], status: JobStatus | null): Derived {
  const byNode = Object.fromEntries(NODES.map((n) => [n.id, [] as JobEvent[]])) as Record<NodeId, JobEvent[]>;
  let current: NodeId = "intake";
  let afterDecision = false;
  let toolCalls = 0;
  let evidence = 0;
  let rounds = 0;
  let seen = false;
  for (const ev of events) {
    if (ev.type === "status" || ev.type === "heartbeat" || ev.type === "end") continue;
    seen = true;
    let n: NodeId = afterDecision && ev.type !== "decision" ? "execute" : nodeOf(ev, current);
    if (ev.type === "stopped" || ev.type === "error") n = current;
    byNode[n].push(ev);
    if (ev.type === "step" || ev.type === "tool_call" || ev.type === "gate" || ev.type === "verdict" || ev.type === "panel" || ev.type === "approval_required") {
      current = n;
    }
    if (ev.type === "decision") afterDecision = true;
    if (ev.type === "tool_call" && n === "tools") toolCalls++;
    if (ev.type === "tool_result") evidence += ev.evidence.length;
    if (ev.type === "step" && ev.node === "investigator") rounds++;
  }

  const state = {} as Record<NodeId, NodeState>;
  const order = NODES.map((n) => n.id);
  const curIdx = order.indexOf(current);
  for (const n of order) {
    const evs = byNode[n];
    let s: NodeState = evs.length ? "done" : "pending";
    if (evs.some((e) => e.type === "warning")) s = "warn";
    if (n === "gate" && evs.some((e) => e.type === "gate" && !e.ok)) {
      s = evs.some((e) => e.type === "gate" && e.ok) ? "warn" : "fail";
    }
    if (n === "panel") {
      const p = evs.find((e) => e.type === "panel");
      if (p && p.type === "panel" && p.decision.outcome !== "pass" && p.decision.outcome !== "skipped") s = p.decision.outcome === "veto" ? "fail" : "warn";
    }
    if (evs.some((e) => e.type === "error" || (e.type === "tool_result" && !e.ok))) s = s === "done" ? "warn" : s;
    if (evs.some((e) => e.type === "error")) s = "fail";
    state[n] = s;
  }
  // investigator <-> tools loop: both count as "the current area" while running.
  if (seen && (status === "running" || status === "queued")) {
    state[current] = "active";
    if (current === "tools" || current === "investigator") {
      for (const n of order.slice(curIdx + 1)) if (n !== "tools") state[n] = "pending";
    }
  }
  if (status === "waiting_approval") state.approval = "waiting";
  if (status === "stopped" || status === "failed") {
    if (state[current] === "done" || state[current] === "active") state[current] = "fail";
  }
  return { byNode, state, current: seen ? current : null, toolCalls, evidence, rounds };
}
