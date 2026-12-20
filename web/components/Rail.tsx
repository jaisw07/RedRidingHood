"use client";

import { type Derived, type FlowNode, NODES, type NodeId, type NodeState } from "@/lib/derive";

const BY = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<NodeId, FlowNode>;

const DOT: Record<NodeState, string> = {
  pending: "border-line bg-void text-transparent",
  active: "border-moon bg-moon text-void rail-live",
  done: "border-moss/70 bg-moss/15 text-moss",
  warn: "border-lantern/80 bg-lantern/15 text-lantern",
  fail: "border-ember bg-ember/15 text-ember",
  waiting: "border-lantern bg-lantern text-void rail-wait",
};

const MARK: Record<NodeState, string> = { pending: "", active: "", done: "✓", warn: "!", fail: "✕", waiting: "?" };

function badges(d: Derived): Partial<Record<NodeId, string>> {
  const b: Partial<Record<NodeId, string>> = {};
  const me = d.byNode.repo_mapper.find((e) => e.type === "repo_map");
  if (me && me.type === "repo_map") b.repo_mapper = `${me.files} files`;
  if (d.rounds) b.investigator = `round ${d.rounds}`;
  if (d.toolCalls) b.tools = `${d.toolCalls} calls`;
  const v = d.byNode.verdict.find((e) => e.type === "verdict");
  if (v && v.type === "verdict") b.verdict = v.verdict.category.replace("_", " ");
  const rejected = d.byNode.gate.filter((e) => e.type === "gate" && !e.ok).length;
  if (rejected) b.gate = `${rejected} rejected`;
  const pe = d.byNode.panel.find((e) => e.type === "panel");
  if (pe && pe.type === "panel" && pe.decision.outcome !== "skipped") b.panel = `${pe.decision.approve}/${pe.decision.valid} approve`;
  if (d.attempts) b.fixer = `attempt ${d.attempts}/3`;
  const pol = d.byNode.policy.filter((e) => e.type === "policy");
  const lp = pol[pol.length - 1];
  if (lp && lp.type === "policy") b.policy = lp.blocked.length ? "blocked" : lp.needs_approval.length ? "needs you" : "clear";
  const ci = d.byNode.sandbox.filter((e) => e.type === "ci_result" || e.type === "ci_wait");
  const lc = ci[ci.length - 1];
  if (lc) b.sandbox = lc.type === "ci_result" ? (lc.passed ? "passed" : "failed") : `${lc.elapsed_s}s`;
  const pp = d.byNode.review_patch.find((e) => e.type === "panel");
  if (pp && pp.type === "panel") b.review_patch = `${pp.decision.approve}/${pp.decision.valid} approve`;
  const fr = d.byNode.finish.find((e) => e.type === "fix_result");
  if (fr && fr.type === "fix_result") b.finish = fr.status;
  return b;
}

function Row({
  node,
  st,
  badge,
  first,
  note,
  onJump,
}: {
  node: FlowNode;
  st: NodeState;
  badge?: string;
  first?: boolean;
  note?: string;
  onJump: (id: NodeId) => void;
}) {
  const live = st === "active" || st === "waiting";
  const walked = st !== "pending";
  return (
    <li className="relative">
      {!first && (
        <span
          aria-hidden
          className={`absolute left-[9px] top-0 h-2.5 w-0.5 -translate-y-full ${live ? "trail-flow" : walked ? "bg-moss/40" : "bg-line"}`}
        />
      )}
      <button
        onClick={() => onJump(node.id)}
        disabled={!walked}
        className={`group flex w-full items-start gap-3 rounded-md py-1 pr-2 text-left transition-colors ${
          walked ? "hover:bg-ash" : "cursor-default"
        } ${live ? "bg-ash/70" : ""}`}
        title={walked ? `Jump to ${node.title} in the log` : node.blurb}
      >
        <span
          className={`mt-[3px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold ${DOT[st]}`}
        >
          {MARK[st]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={`truncate ${walked ? "text-bone" : "text-fog/70"} ${live ? "font-semibold" : ""}`}>
              {node.title}
              {note && <span className="ml-1.5 text-xs text-fog">{note}</span>}
            </span>
            {badge && <span className="shrink-0 font-mono text-xs text-fog">{badge}</span>}
          </span>
          {live && (
            <span className="block text-sm leading-snug text-fog">
              {node.blurb} <span className="text-fog/70">· {node.who}</span>
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

const FIX: NodeId[] = ["fixer", "policy", "sandbox", "review_patch", "finish"];

/** The agent graph as one compact trail that always fits the screen. Click a walked step to jump the log there. */
export function Rail({ d, onJump }: { d: Derived; onJump: (id: NodeId) => void }) {
  const b = badges(d);
  const row = (id: NodeId, extra: { first?: boolean; note?: string } = {}) => (
    <Row key={id} node={BY[id]} st={d.state[id]} badge={b[id]} onJump={onJump} {...extra} />
  );
  const executed = d.byNode.execute.length > 0;
  const fixLive = FIX.some((id) => d.state[id] === "active" || d.state[id] === "waiting");

  return (
    <nav aria-label="Agent steps" className="flex flex-col gap-4">
      <ol className="flex flex-col gap-2.5">
        {row("intake", { first: true })}
        {row("log_analyst", { note: "parallel" })}
        {row("repo_mapper", { note: "parallel" })}
        {row("investigator")}
        {row("tools", { note: "⇄ loop" })}
        {row("verdict")}
        {row("gate")}
        {row("planner")}
        {row("panel")}
        {row("approval")}
      </ol>

      {d.fixing ? (
        <div className={`rounded-lg border p-2 pl-2.5 ${fixLive ? "border-blood/60" : "border-line"}`}>
          <div className="mb-1.5 flex justify-between text-xs text-fog">
            <span>Fix loop on the bot&apos;s fork</span>
            <span>up to 3 tries</span>
          </div>
          <ol className="flex flex-col gap-2.5">{FIX.map((id, i) => row(id, { first: i === 0 }))}</ol>
        </div>
      ) : executed ? (
        <ol>{row("execute", { first: true })}</ol>
      ) : (
        <div className="rounded-lg border border-dashed border-line px-3 py-2 text-sm text-fog/80">
          Then: a fix loop on the bot&apos;s fork, or a rerun or report. It opens once you decide.
        </div>
      )}

      {d.current && (
        <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
          {[
            ["tool calls", d.toolCalls],
            ["evidence", d.evidence],
            d.fixing ? ["fix tries", `${d.attempts}/3`] : ["rounds", `${d.rounds}/8`],
          ].map(([k, v]) => (
            <div key={k}>
              <dd className="font-mono text-lg text-bone">{v}</dd>
              <dt className="text-xs text-fog">{k}</dt>
            </div>
          ))}
        </dl>
      )}
    </nav>
  );
}
