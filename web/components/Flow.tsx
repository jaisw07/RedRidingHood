"use client";

import { type Derived, type FlowNode, NODES, type NodeId, type NodeState } from "@/lib/derive";

const STYLE: Record<NodeState, string> = {
  pending: "border-fog/20 text-fog/60",
  active: "border-cyan text-bone node-active",
  done: "border-cyan/50 text-bone",
  warn: "border-amber-300/70 text-bone",
  fail: "border-ember text-bone",
  waiting: "border-amber-300 text-bone node-waiting",
};

const ICON: Record<NodeState, string> = {
  pending: "○",
  active: "◉",
  done: "✓",
  warn: "!",
  fail: "✗",
  waiting: "?",
};

const ICON_COLOR: Record<NodeState, string> = {
  pending: "text-fog/50",
  active: "text-cyan",
  done: "text-cyan",
  warn: "text-amber-300",
  fail: "text-ember",
  waiting: "text-amber-300",
};

function Box({
  node,
  st,
  selected,
  badge,
  onClick,
}: {
  node: FlowNode;
  st: NodeState;
  selected: boolean;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`group relative w-full border bg-night/90 px-3 py-2 text-left transition hover:bg-ash ${STYLE[st]} ${
        selected ? "outline-2 outline-offset-2 outline-bone/70" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-base font-bold">
          <span className={`w-4 text-center font-mono ${ICON_COLOR[st]}`}>{ICON[st]}</span>
          {node.title}
        </span>
        <span className="font-mono text-[11px] uppercase tracking-wider text-fog">{node.who}</span>
      </div>
      <div className="mt-0.5 pl-6 text-sm text-fog">{node.blurb}</div>
      {badge && (
        <span className="absolute -top-2 right-2 border border-cyan/60 bg-void px-1.5 font-mono text-[11px] text-cyan">
          {badge}
        </span>
      )}
    </button>
  );
}

function Edge({ live }: { live: boolean }) {
  return (
    <div className="flex h-6 justify-center">
      <div className={`w-0.5 ${live ? "edge-live" : "bg-blood/40"}`} />
    </div>
  );
}

export function Flow({
  d,
  selected,
  onSelect,
}: {
  d: Derived;
  selected: NodeId | null;
  onSelect: (n: NodeId) => void;
}) {
  const by = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<NodeId, FlowNode>;
  const st = d.state;
  const box = (id: NodeId, badge?: string) => (
    <Box node={by[id]} st={st[id]} selected={selected === id} badge={badge} onClick={() => onSelect(id)} />
  );
  const live = (id: NodeId) => st[id] === "active" || st[id] === "waiting";
  const gateRetries = d.byNode.gate.filter((e) => e.type === "gate" && !e.ok).length;
  const pe = d.byNode.panel.find((e) => e.type === "panel");
  const panelBadge =
    pe && pe.type === "panel" && pe.decision.outcome !== "skipped"
      ? `${pe.decision.outcome} ${pe.decision.approve}/${pe.decision.valid}`
      : undefined;
  const me = d.byNode.repo_mapper.find((e) => e.type === "repo_map");
  const mapBadge = me && me.type === "repo_map" ? `${me.stack} · ${me.files} files` : undefined;
  const loopLive = st.tools === "active" || st.investigator === "active";
  const loopFix = st.fixer === "active" || st.sandbox === "active" || st.policy === "active";
  const pol = d.byNode.policy.filter((e) => e.type === "policy");
  const lastPol = pol[pol.length - 1];
  const policyBadge =
    lastPol && lastPol.type === "policy"
      ? lastPol.blocked.length
        ? "blocked"
        : lastPol.needs_approval.length
          ? "needs you"
          : "clear"
      : undefined;
  const ci = d.byNode.sandbox.filter((e) => e.type === "ci_result" || e.type === "ci_wait");
  const lastCi = ci[ci.length - 1];
  const ciBadge = !lastCi
    ? undefined
    : lastCi.type === "ci_result"
      ? lastCi.passed
        ? "CI passed"
        : "CI failed"
      : `CI ${lastCi.elapsed_s}s`;
  const pp = d.byNode.review_patch.find((e) => e.type === "panel");
  const patchBadge = pp && pp.type === "panel" ? `${pp.decision.outcome} ${pp.decision.approve}/${pp.decision.valid}` : undefined;
  const fr = d.byNode.finish.find((e) => e.type === "fix_result");
  const resultBadge = fr && fr.type === "fix_result" ? fr.status : undefined;

  return (
    <div className="flex flex-col">
      {box("intake")}
      <Edge live={live("log_analyst") || live("repo_mapper")} />
      {/* These two run in parallel; the investigator waits for both. */}
      <div className="grid grid-cols-2 gap-2">
        {box("log_analyst")}
        {box("repo_mapper", mapBadge)}
      </div>
      <Edge live={live("investigator")} />
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-0">
        {box("investigator", d.rounds ? `round ${d.rounds}` : undefined)}
        <div className="flex flex-col items-center px-1 font-mono text-lg leading-none">
          <span className={loopLive ? "animate-pulse text-cyan" : "text-blood/60"}>⇄</span>
        </div>
        {box("tools", d.toolCalls ? `${d.toolCalls} calls` : undefined)}
      </div>
      <Edge live={live("verdict")} />
      {box("verdict")}
      <Edge live={live("gate")} />
      {box("gate", gateRetries ? `${gateRetries} rejected` : undefined)}
      <Edge live={live("planner")} />
      {box("planner")}
      <Edge live={live("panel")} />
      {box("panel", panelBadge)}
      <Edge live={live("approval")} />
      {box("approval")}
      <Edge live={live("fixer") || live("execute")} />
      {/* Two ways out of your call: the sandbox fix loop, or a rerun / report. */}
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <div className={`flex flex-col border border-dashed p-2 ${d.fixing ? "border-blood/50" : "border-fog/15"}`}>
          <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-fog">
            <span>fix loop · bot fork</span>
            <span className={loopFix ? "animate-pulse text-cyan" : ""}>↺ max 3</span>
          </div>
          {box("fixer", d.attempts ? `attempt ${d.attempts}/3` : undefined)}
          <Edge live={live("policy")} />
          {box("policy", policyBadge)}
          <Edge live={live("sandbox")} />
          {box("sandbox", ciBadge)}
          <Edge live={live("review_patch")} />
          {box("review_patch", patchBadge)}
          <Edge live={live("finish")} />
          {box("finish", resultBadge)}
        </div>
        <div className="w-40">{box("execute")}</div>
      </div>
    </div>
  );
}
