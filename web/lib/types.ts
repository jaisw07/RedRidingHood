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
  /** Set by code when the model failed: RATE_LIMITED | TIMEOUT | MODEL_ERROR. */
  error_code?: string | null;
}

export interface Evidence {
  id: string;
  kind: string;
  source: string;
  text: string;
}

export interface FixPlan {
  summary: string;
  steps: string[];
  files: string[];
  risks: string;
}

export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
  reason: string;
}

export interface PatchCheck {
  blocked: string[];
  needs_approval: string[];
}

export type ApprovalMode = "plan" | "each_push";

export interface ProposedAction {
  kind: "fix_plan" | "rerun" | "report" | "choose_test_fix" | "patch" | "paused";
  title: string;
  detail: string;
  options: string[];
  panel?: PanelDecision | null;
  plan?: FixPlan | null; // fix_plan: the plan you approve; the fixer must follow it
  diff?: string | null; // patch: the applied diff you approve
  restore_points?: RestorePoint[]; // paused: where the sandbox branch can be reset to
}

/** The earlier verdict a retry disputes (api/app/retry.py previous_brief). */
export interface RetryPrevious {
  category: Category;
  confidence: Confidence;
  summary: string;
  root_cause: string;
  suspect_files: string[];
}

export interface RestorePoint {
  choice: string; // "restore_<n>"
  n: number; // 0 = the original failing commit
  sha: string;
  label: string;
}

export interface RerunRun {
  label: string;
  conclusion: string | null;
  run_url: string;
  attempt: number | null;
}

export interface CiStep {
  name: string;
  status: string | null;
  conclusion: string | null;
}

export interface CiJob extends CiStep {
  steps: CiStep[];
}

export interface FixAttempt {
  n: number;
  note: string;
  passed: boolean | null;
  result: string | null;
  run_url: string | null;
  sha: string | null;
  review?: string[] | null; // why the panel or the user rejected this attempt
}

export interface MemoryMatch {
  run_url: string;
  verdict: Category;
  confidence: Confidence;
  outcome: string;
  confirmed: boolean;
  age: string;
  summary: string;
  job_id: string;
}

export type FixStatus = "passed" | "stopped" | "rejected" | "error";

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
    | { type: "memory"; matches: MemoryMatch[]; fingerprint: string }
    | { type: "thought"; text: string }
    | { type: "warning"; text: string }
    | { type: "gate"; ok: boolean; text: string; errors?: string[] }
    | { type: "verdict"; verdict: Verdict; cited: Evidence[]; crashed?: boolean }
    | {
        type: "rerun_result";
        passed: boolean;
        confidence: Confidence;
        old_confidence: Confidence;
        text: string;
        evidence_id: string;
        runs: RerunRun[];
      }
    | { type: "mode"; approval_mode: ApprovalMode }
    | { type: "pause_requested"; text: string }
    | { type: "retry"; retry_of: string; note: string; previous: RetryPrevious | null }
    | { type: "restored"; n: number; sha: string; label: string; commit_url: string }
    | {
        type: "panel";
        decision: PanelDecision;
        warning?: string | null;
        confidence_capped?: Confidence | null;
        stage?: "verdict" | "patch";
      }
    | { type: "fix_plan"; plan: FixPlan; files: string[] }
    | { type: "fix_attempt"; n: number; ok: boolean; text: string; diff?: string; paths?: string[] }
    | { type: "policy"; blocked: string[]; needs_approval: string[] }
    | { type: "sandbox_push"; n: number; sha: string; commit_url: string; run_url: string; trigger: string }
    | {
        type: "ci_wait";
        stage?: "rerun"; // rerun to confirm (no fix attempt, no budget)
        label?: string;
        n: number;
        max?: number;
        run_url: string;
        status: string | null;
        elapsed_s: number;
        jobs: CiJob[];
        budget?: { time_left_s: number; tokens_left: number; attempts_left: number };
      }
    | {
        type: "ci_result";
        stage?: "rerun";
        label?: string;
        n: number;
        passed: boolean;
        result: string;
        run_url: string;
        fingerprint?: string | null;
        excerpt?: string | null;
      }
    | {
        type: "fix_result";
        status: FixStatus;
        reason: string | null;
        attempts: FixAttempt[];
        diff: string | null;
        panel: PanelDecision | null;
        branch_url?: string;
        compare_url?: string;
      }
    | { type: "approval_required"; proposal: ProposedAction }
    | { type: "decision"; choice: string; note?: string | null }
    | { type: "error"; code: string; text: string }
    | { type: "stopped"; text: string }
    | { type: "done"; text: string }
    | { type: "heartbeat"; status: JobStatus }
    | { type: "end"; status: JobStatus }
  );
