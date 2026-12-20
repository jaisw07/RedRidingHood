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
  | "planner"
  | "panel"
  | "approval"
  | "fixer"
  | "policy"
  | "sandbox"
  | "review_patch"
  | "finish"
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
  { id: "planner", title: "Fix planner", who: "main model", blurb: "A short plan you approve before any edit" },
  { id: "panel", title: "Reviewer panel", who: "3 model families", blurb: "Independent votes; code counts them" },
  { id: "approval", title: "Your call", who: "human", blurb: "Approve or reject the next action" },
  { id: "fixer", title: "Fixer", who: "main model", blurb: "Proposes edits only; code applies them" },
  { id: "policy", title: "Policy gate", who: "code, no LLM", blurb: "No tests, workflows or secrets; size cap" },
  { id: "sandbox", title: "Sandbox CI", who: "bot fork", blurb: "One commit per attempt, real GitHub CI" },
  { id: "review_patch", title: "Patch review", who: "3 model families", blurb: "Panel votes on the final patch" },
  { id: "finish", title: "Result", who: "code", blurb: "Compare link; you open the PR yourself" },
  { id: "execute", title: "Executor", who: "code", blurb: "Rerun or report (after approval)" },
];

const DIAGNOSIS = new Set<NodeId>(["intake", "log_analyst", "repo_mapper", "investigator", "tools", "verdict", "gate", "panel"]);

const STEP_NODE: Record<string, NodeId> = {
  push: "sandbox",
  wait_ci: "sandbox",
  rerun: "execute",
  judge: "fixer",
  patch_approval: "approval",
};

export function nodeOf(ev: JobEvent, current: NodeId): NodeId {
  switch (ev.type) {
    case "step":
      return STEP_NODE[ev.node] ?? (ev.node as NodeId) ?? current;
    case "fix_plan":
      return "planner";
    case "fix_attempt":
      return "fixer";
    case "policy":
      return "policy";
    case "ci_wait":
    case "ci_result":
      return ev.stage === "rerun" ? "execute" : "sandbox";
    case "sandbox_push":
    case "restored":
      return "sandbox";
    case "rerun_result":
      return "execute";
    case "fix_result":
      return "finish";
    case "tool_call":
    case "tool_result":
      if (ev.id.startsWith("intake_")) return "intake";
      return ev.id.startsWith("map_") ? "repo_mapper" : "tools";
    case "repo_map":
      return "repo_mapper";
    case "memory":
      return "intake";
    case "analyst":
      return "log_analyst";
    case "thought":
      return "investigator";
    case "gate":
      return "gate";
    case "verdict":
      return "verdict";
    case "panel":
      return ev.stage === "patch" ? "review_patch" : "panel";
    case "approval_required":
    case "decision":
      return "approval";
    default:
      return current;
  }
}

// Events that move "where the agent is now" (others can arrive from parallel nodes).
const MOVES = new Set<JobEvent["type"]>([
  "step", "tool_call", "gate", "verdict", "panel", "approval_required", "fix_plan", "fix_attempt", "policy",
  "sandbox_push", "ci_wait", "ci_result", "fix_result", "rerun_result", "restored",
]);

export interface Derived {
  byNode: Record<NodeId, JobEvent[]>;
  state: Record<NodeId, NodeState>;
  current: NodeId | null;
  toolCalls: number;
  evidence: number;
  rounds: number;
  attempts: number; // fix attempts started
  fixing: boolean; // the job went down the fix loop (vs rerun/report)
  nodes: NodeId[]; // the node each event belongs to, parallel to the events array
}

export function derive(events: JobEvent[], status: JobStatus | null): Derived {
  const byNode = Object.fromEntries(NODES.map((n) => [n.id, [] as JobEvent[]])) as Record<NodeId, JobEvent[]>;
  let current: NodeId = "intake";
  let afterDecision = false;
  let toolCalls = 0;
  let evidence = 0;
  let rounds = 0;
  let seen = false;
  let attempts = 0;
  const nodes: NodeId[] = [];
  for (const ev of events) {
    if (ev.type === "status" || ev.type === "heartbeat" || ev.type === "end") {
      nodes.push(current);
      continue;
    }
    seen = true;
    let n: NodeId = nodeOf(ev, current);
    // After your first decision, anything that isn't a fix-loop node is the executor's work.
    if (afterDecision && DIAGNOSIS.has(n)) n = "execute";
    if (!byNode[n]) n = current; // an unknown step node name
    if (ev.type === "stopped" || ev.type === "error" || ev.type === "mode" || ev.type === "pause_requested") n = current;
    byNode[n].push(ev);
    nodes.push(n);
    if (MOVES.has(ev.type)) current = n;
    if (ev.type === "decision") afterDecision = true;
    // A failed rerun sends the agent back to investigate: that is diagnosis again, not executor work.
    if (ev.type === "rerun_result" && !ev.passed) {
      afterDecision = false;
      rounds = 0;
    }
    if (ev.type === "tool_call" && n === "tools") toolCalls++;
    if (ev.type === "tool_result") evidence += ev.evidence.length;
    if (ev.type === "step" && ev.node === "investigator") rounds++;
    if (ev.type === "fix_attempt") attempts = Math.max(attempts, ev.n);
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
    if (n === "fixer" && evs.some((e) => e.type === "fix_attempt" && !e.ok)) s = "warn";
    if (n === "policy" && evs.some((e) => e.type === "policy" && e.blocked.length)) s = "warn";
    if (n === "sandbox") {
      const res = evs.filter((e) => e.type === "ci_result" && e.stage !== "rerun");
      const last = res[res.length - 1];
      if (last && last.type === "ci_result") s = last.passed ? (res.length > 1 ? "warn" : "done") : "warn";
    }
    if (n === "review_patch") {
      const p = evs.find((e) => e.type === "panel");
      if (p && p.type === "panel" && p.decision.outcome !== "pass" && p.decision.outcome !== "skipped") s = p.decision.outcome === "veto" ? "fail" : "warn";
    }
    if (n === "finish") {
      const r = evs.find((e) => e.type === "fix_result");
      if (r && r.type === "fix_result" && r.status !== "passed") s = r.status === "rejected" ? "warn" : "fail";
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
  const fixing = ["fixer", "policy", "sandbox", "review_patch", "finish"].some((k) => byNode[k as NodeId].length > 0);
  return { byNode, state, current: seen ? current : null, toolCalls, evidence, rounds, attempts, fixing, nodes };
}
