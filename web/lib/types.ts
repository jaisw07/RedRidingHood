// Mirrors api/app/schemas.py and the event shapes emitted by api/app/graph.py + jobs.py.

export type Category =
  | "regression"
  | "dependency"
  | "flaky"
  | "infra"
  | "pre_existing"
  | "test_issue"
  | "inconclusive";

export type Confidence = "low" | "medium" | "high";

export interface Verdict {
  category: Category;
  confidence: Confidence;
  summary: string;
  root_cause: string;
  evidence_ids: string[];
  failing_tests: string[];
  suspect_files: string[];
  missing_evidence: string[];
  injection_noted: boolean;
}

export interface Evidence {
  id: string;
  kind: string;
  source: string;
  text: string;
}

export interface ProposedAction {
  kind: "fix_plan" | "rerun" | "report" | "choose_test_fix";
  title: string;
  detail: string;
  options: string[];
  panel?: PanelDecision | null;
}

export interface PanelVote {
  vote: "approve" | "reject" | "unsure";
  unsafe: boolean;
  reason: string;
  evidence_ids: string[];
}

export interface MemberResult {
  member: string;
  family: string;
  model: string;
  vote: PanelVote | null;
  error: string | null;
  dropped_ids: string[];
  ms: number;
}

export type PanelOutcome = "pass" | "veto" | "split" | "inconclusive" | "skipped";

export interface PanelDecision {
  outcome: PanelOutcome;
  reason: string;
  size: number;
  quorum: number;
  valid: number;
  approve: number;
  reject: number;
  unsure: number;
  members: MemberResult[];
}

export interface RepoMap {
  repo: string;
  sha: string;
  stack: string;
  files: number;
  py_files: number;
  configs: string[];
  mermaid: string | null;
  node_ids: Record<string, string>; // repo path -> Mermaid node id (for highlighting)
  notes: string[];
  cached: boolean;
  nav: string;
  nav_source: string; // model name, "cached" or "deterministic" (LLM step failed)
  evidence_id: string;
}

export type JobStatus = "queued" | "running" | "waiting_approval" | "done" | "failed" | "stopped";

interface Base {
  seq?: number;
  ts?: number;
}

export type JobEvent = Base &
  (
    | { type: "status"; status: JobStatus; run_url?: string }
    | { type: "step"; node: string; text: string }
    | { type: "tool_call"; id: string; tool: string; args: Record<string, unknown> }
    | {
        type: "tool_result";
        id: string;
        tool: string;
        ok: boolean;
        ms: number;
        brief: string;
        evidence: Evidence[];
        injection: string[];
      }
    | { type: "analyst"; text: string }
    | ({ type: "repo_map" } & RepoMap)
    | { type: "thought"; text: string }
    | { type: "warning"; text: string }
    | { type: "gate"; ok: boolean; text: string; errors?: string[] }
    | { type: "verdict"; verdict: Verdict; cited: Evidence[] }
    | { type: "panel"; decision: PanelDecision; warning: string | null; confidence_capped: Confidence | null }
    | { type: "approval_required"; proposal: ProposedAction }
    | { type: "decision"; choice: string; note?: string | null }
    | { type: "error"; code: string; text: string }
    | { type: "stopped"; text: string }
    | { type: "done"; text: string }
    | { type: "heartbeat"; status: JobStatus }
    | { type: "end"; status: JobStatus }
  );
