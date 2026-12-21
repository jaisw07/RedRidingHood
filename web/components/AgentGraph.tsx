"use client";

/**
 * The whole LangGraph graph (api/app/graph.py build_graph) with its MCP tools, drawn as SVG.
 * A lantern token walks a scenario through the real edges; every node can be clicked for what it does.
 * Node and edge names match the code, so this stays honest when the graph changes: update both.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Kind = "model" | "code" | "you" | "write" | "end";
type Side = "t" | "b" | "l" | "r";

interface Node {
  x: number;
  y: number;
  label: string;
  sub: string;
  kind: Kind;
  w?: number;
  info: string;
}

const W = 156;
const H = 46;

const NODES: Record<string, Node> = {
  start: { x: 560, y: 36, w: 210, label: "You paste a failed run", sub: "", kind: "end", info: "POST /jobs. A precheck reads the run once: if it didn't fail, there's nothing to hunt and no model is called. Otherwise a background job starts and the browser streams its events." },
  intake: { x: 560, y: 120, label: "intake", sub: "code · 3 MCP tools", kind: "code", info: "Plain code, no model. Every hunt needs the run summary, the first error and failure memory, so code fetches them instead of spending model rounds." },
  log_analyst: { x: 440, y: 210, label: "log_analyst", sub: "cheap model", kind: "model", info: "Boils the failing log down to six bullets with evidence IDs. Keeps the huge raw log out of the investigator's context, on a cheaper model. Runs in parallel with the repo mapper." },
  repo_mapper: { x: 680, y: 210, label: "repo_mapper", sub: "code + cheap model", kind: "model", info: "get_repo_map builds the file tree, config files and the Python import graph in code; the cheap model writes a short nav.md on top. Cached per repo and commit." },
  investigator: { x: 560, y: 305, label: "investigator", sub: "main model + tools", kind: "model", info: "The agent. It decides which read-only tool to call next and when it has enough. Up to 8 rounds, then its tools are taken away and it must answer." },
  tools: { x: 320, y: 295, label: "tools", sub: "runs the calls", kind: "code", info: "Runs each tool call through the MCP server. Results are bounded, redacted, wrapped as untrusted data, and their evidence gets server-issued IDs. A failing tool returns a typed error, never a crash." },
  verdict: { x: 560, y: 395, label: "verdict", sub: "main model · schema", kind: "model", info: "Structured output: category, confidence, root cause and the evidence IDs it rests on. It is told which IDs are real." },
  gate: { x: 560, y: 485, label: "evidence gate", sub: "code", kind: "code", info: "Rejects any ID no tool issued, and any verdict without the right kind of evidence (a dependency verdict needs a dependency_diff). One retry with the errors fed back; fail twice and it's downgraded to inconclusive." },
  planner: { x: 790, y: 575, label: "planner", sub: "main model · schema", kind: "model", info: "For regression and dependency verdicts: a concrete fix plan (steps, files, risks), so the panel and you review something specific." },
  panel: { x: 560, y: 665, label: "reviewer panel", sub: "1–5 other families", kind: "model", info: "Models from different families vote approve, reject or unsure, with an unsafe flag. Code counts: quorum, majority of valid votes, one unsafe flag vetoes. Anything but a pass caps high confidence at medium." },
  propose: { x: 560, y: 750, label: "propose", sub: "code picks the action", kind: "code", info: "The next action comes from the verdict category, in code: fix plan, rerun to confirm, test fix choice, or a report. The model never builds it. The verdict is also written to failure memory." },
  approval: { x: 560, y: 840, label: "approval", sub: "interrupt() · waits", kind: "you", info: "LangGraph interrupt(): the graph is checkpointed in Postgres and nothing runs while it waits. Your click resumes it from the checkpoint, minutes or days later." },
  execute: { x: 170, y: 945, label: "report", sub: "code", kind: "code", info: "Pre-existing, inconclusive, rejected or hand-over: a closing message with what was checked and what was missing. Nothing is written anywhere." },
  rerun: { x: 380, y: 945, label: "rerun", sub: "writes: CI rerun", kind: "write", info: "Flaky or infra: reruns the failing commit (on the bot's fork if it has no access). The result is new evidence: a pass raises confidence, a fail sends the agent back to investigate once." },
  fixer: { x: 680, y: 945, label: "fixer", sub: "main model", kind: "model", info: "Proposes find-and-replace edits only. It sees the plan, prefetched files and every earlier attempt with why it failed." },
  policy: { x: 885, y: 945, label: "policy gate", sub: "code", kind: "code", info: "Checks the patch as actually applied: no workflows, no test files unless unlocked, no secrets or odd paths, Python must parse. Big, deleting or off-plan patches go to you." },
  patch_approval: { x: 885, y: 1035, label: "patch approval", sub: "interrupt()", kind: "you", info: "Only when the patch needs a human (large, deletes files, off-plan) or you chose 'approve each push'." },
  push: { x: 885, y: 1125, label: "push", sub: "writes: bot fork", kind: "write", info: "The only place code writes: one commit per attempt on rrh/<job> in the bot's fork, so each attempt is a restore point. Never the user's repo." },
  wait_ci: { x: 885, y: 1215, label: "wait for CI", sub: "real GitHub Actions", kind: "code", info: "Dispatches the workflow and polls every 10 s, streaming job and step status. Stop cancels the CI run too." },
  judge: { x: 680, y: 1215, label: "judge", sub: "code · stop rules", kind: "code", info: "CI passed: on to the panel. Failed: fingerprint the error and check the stop rules (3 attempts, same error twice, 20 min, 400k tokens), else back to the fixer with the error." },
  review_patch: { x: 680, y: 1305, label: "patch review", sub: "panel on final diff", kind: "model", info: "The panel reviews the passing diff against the plan. A rejection sends it back to the fixer with the reasons." },
  paused: { x: 470, y: 1035, label: "paused", sub: "interrupt()", kind: "you", info: "You pressed Pause: it stops before the next attempt. Resume, stop, or restore an earlier attempt's commit." },
  finish: { x: 470, y: 1305, label: "finish", sub: "compare link", kind: "code", info: "Fix passed: a compare link from your branch to the bot's, so you open the PR yourself. Gave up: why, and the last attempt. The outcome goes to failure memory." },
  end: { x: 300, y: 1395, w: 150, label: "END", sub: "", kind: "end", info: "The job ends: done, failed or stopped. The event log stays, so the hunt can be reopened and replayed." },
};

const TOOLS = [
  "get_run_summary",
  "get_failure_excerpt",
  "recall_failure",
  "search_log",
  "get_pr_diff",
  "read_file_at",
  "get_sibling_failures",
  "dependency_diff",
  "get_repo_map",
];
const MCP = { x: 14, y: 92, w: 208 };
const CHIP_H = 30;
const CHIP_GAP = 6;
const chipY = (i: number) => MCP.y + 40 + i * (CHIP_H + CHIP_GAP);
const MCP_H = 40 + TOOLS.length * (CHIP_H + CHIP_GAP) + 4;

// [from, fromSide, fromOffset, to, toSide, toOffset, label?]
type EdgeSpec = [string, Side, number, string, Side, number, string?];
const EDGES: Record<string, EdgeSpec> = {
  "start>intake": ["start", "b", 0, "intake", "t", 0],
  "intake>log_analyst": ["intake", "b", -30, "log_analyst", "t", 0],
  "intake>repo_mapper": ["intake", "b", 30, "repo_mapper", "t", 0],
  "log_analyst>investigator": ["log_analyst", "b", 0, "investigator", "t", -30],
  "repo_mapper>investigator": ["repo_mapper", "b", 0, "investigator", "t", 30],
  "investigator>tools": ["investigator", "l", -14, "tools", "r", -4],
  "tools>investigator": ["tools", "r", 8, "investigator", "l", -2],
  "investigator>verdict": ["investigator", "b", 0, "verdict", "t", 0],
  "verdict>gate": ["verdict", "b", 0, "gate", "t", 0],
  "gate>verdict": ["gate", "l", 0, "verdict", "l", 0, "retry once"],
  "gate>planner": ["gate", "r", 0, "planner", "t", 0, "regression · dependency"],
  "gate>panel": ["gate", "b", 0, "panel", "t", 0, "other verdicts"],
  "planner>panel": ["planner", "l", 0, "panel", "r", 0],
  "panel>propose": ["panel", "b", 0, "propose", "t", 0],
  "propose>approval": ["propose", "b", 0, "approval", "t", 0],
  "approval>execute": ["approval", "l", 0, "execute", "t", 0],
  "approval>rerun": ["approval", "b", -40, "rerun", "t", 0],
  "approval>fixer": ["approval", "b", 40, "fixer", "t", 0, "plan approved"],
  "approval>planner": ["approval", "r", 0, "planner", "b", 30, "test edits unlocked"],
  "rerun>investigator": ["rerun", "t", 30, "investigator", "l", 16, "rerun failed"],
  "rerun>end": ["rerun", "b", 0, "end", "t", 20],
  "execute>end": ["execute", "b", 0, "end", "l", 0],
  "fixer>policy": ["fixer", "r", 0, "policy", "l", 0],
  "policy>fixer": ["policy", "t", -30, "fixer", "t", 40, "blocked"],
  "policy>patch_approval": ["policy", "b", 0, "patch_approval", "t", 0],
  "policy>push": ["policy", "r", 0, "push", "r", 0, "clean"],
  "patch_approval>push": ["patch_approval", "b", 0, "push", "t", 0],
  "push>wait_ci": ["push", "b", 0, "wait_ci", "t", 0],
  "wait_ci>judge": ["wait_ci", "l", 0, "judge", "r", 0],
  "judge>fixer": ["judge", "t", 0, "fixer", "b", 0, "CI failed"],
  "judge>review_patch": ["judge", "b", 0, "review_patch", "t", 0, "CI passed"],
  "judge>finish": ["judge", "l", 0, "finish", "t", 40, "stop rule"],
  "review_patch>fixer": ["review_patch", "l", -10, "fixer", "l", 8, "rejected"],
  "review_patch>finish": ["review_patch", "l", 10, "finish", "r", 10],
  "fixer>paused": ["fixer", "l", -8, "paused", "t", 20],
  "paused>fixer": ["paused", "r", 0, "fixer", "b", -40],
  "paused>finish": ["paused", "b", 0, "finish", "t", -20],
  "finish>end": ["finish", "b", 0, "end", "r", 0],
};

function anchor(id: string, side: Side, off: number): [number, number] {
  const n = NODES[id];
  const hw = (n.w ?? W) / 2;
  const hh = (n.kind === "end" ? 34 : H) / 2;
  if (side === "t") return [n.x + off, n.y - hh];
  if (side === "b") return [n.x + off, n.y + hh];
  if (side === "l") return [n.x - hw, n.y + off];
  return [n.x + hw, n.y + off];
}
const DIR: Record<Side, [number, number]> = { t: [0, -1], b: [0, 1], l: [-1, 0], r: [1, 0] };

function edgePath(spec: EdgeSpec) {
  const [f, fs, fo, t, ts, to] = spec;
  const a = anchor(f, fs, fo);
  const b = anchor(t, ts, to);
  const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const loop = fs === ts; // both ends on the same side: bow outwards
  const k = loop ? 46 : Math.min(90, Math.max(18, dist / 2.4));
  const c1 = [a[0] + DIR[fs][0] * k, a[1] + DIR[fs][1] * k];
  const c2 = [b[0] + DIR[ts][0] * k, b[1] + DIR[ts][1] * k];
  const mid = [0.125 * a[0] + 0.375 * c1[0] + 0.375 * c2[0] + 0.125 * b[0], 0.125 * a[1] + 0.375 * c1[1] + 0.375 * c2[1] + 0.125 * b[1]];
  return { d: `M${a[0]},${a[1]} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${b[0]},${b[1]}`, mid };
}

interface Step {
  at: string[];
  via?: string[];
  chips?: string[];
  text: string;
}

const SCENARIOS: { id: string; label: string; steps: Step[] }[] = [
  {
    id: "fix",
    label: "A regression, fixed",
    steps: [
      { at: ["start"], text: "You paste a failed run. A precheck confirms it failed, then a background job starts; the browser follows its event log over SSE." },
      { at: ["intake"], via: ["start>intake"], chips: ["get_run_summary", "get_failure_excerpt", "recall_failure"], text: "Code, not a model, calls three MCP tools every hunt needs: the run summary, the first error, and failure memory." },
      { at: ["log_analyst", "repo_mapper"], via: ["intake>log_analyst", "intake>repo_mapper"], chips: ["get_repo_map"], text: "Two agents run in parallel: the log analyst condenses the log on a cheap model, the repo mapper draws the import graph." },
      { at: ["investigator"], via: ["log_analyst>investigator", "repo_mapper>investigator"], text: "The investigator waits for both, then decides for itself what to check first." },
      { at: ["tools"], via: ["investigator>tools"], chips: ["get_pr_diff"], text: "It asks for the PR diff. Read-only: the model has no tool that writes." },
      { at: ["investigator"], via: ["tools>investigator"], text: "The result comes back redacted, wrapped as untrusted data, with server-issued evidence IDs." },
      { at: ["tools"], via: ["investigator>tools"], chips: ["read_file_at"], text: "It reads the changed function at the failing commit." },
      { at: ["investigator"], via: ["tools>investigator"], text: "Enough evidence: it stops calling tools." },
      { at: ["verdict"], via: ["investigator>verdict"], text: "A structured verdict: regression, high confidence, citing the evidence IDs." },
      { at: ["gate"], via: ["verdict>gate"], text: "The evidence gate checks every cited ID is real and of the right kind. Passed." },
      { at: ["planner"], via: ["gate>planner"], text: "A regression gets a fix plan: steps, files, risks." },
      { at: ["panel"], via: ["planner>panel"], text: "Three models from other families vote on the verdict and the plan. Code counts the votes: pass." },
      { at: ["propose"], via: ["panel>propose"], text: "Code picks the action from the category: a fix plan to approve." },
      { at: ["approval"], via: ["propose>approval"], text: "interrupt(): the graph is checkpointed and waits. Nothing touches GitHub until you approve." },
      { at: ["fixer"], via: ["approval>fixer"], text: "You approve. The fixer proposes find-and-replace edits." },
      { at: ["policy"], via: ["fixer>policy"], text: "The policy gate checks the patch as applied: no workflows, no tests, Python parses. Clean." },
      { at: ["push"], via: ["policy>push"], text: "Code commits it to rrh/<job> on the bot's fork. The only write, and never your repo." },
      { at: ["wait_ci"], via: ["push>wait_ci"], text: "Real GitHub Actions runs on the fork; the UI shows live job and step status." },
      { at: ["judge"], via: ["wait_ci>judge"], text: "Say this attempt fails CI. The judge checks the stop rules: still under budget." },
      { at: ["fixer"], via: ["judge>fixer"], text: "Back to the fixer with the CI error. It sees what it tried and why it failed." },
      { at: ["policy"], via: ["fixer>policy"], text: "Attempt two passes the policy gate." },
      { at: ["push"], via: ["policy>push"], text: "A second commit on top of the first: each attempt is a restore point." },
      { at: ["wait_ci"], via: ["push>wait_ci"], text: "CI runs again." },
      { at: ["judge"], via: ["wait_ci>judge"], text: "Green." },
      { at: ["review_patch"], via: ["judge>review_patch"], text: "The panel reviews the final diff against the approved plan. Pass." },
      { at: ["finish"], via: ["review_patch>finish"], text: "You get a compare link and open the PR yourself. The outcome goes to failure memory." },
      { at: ["end"], via: ["finish>end"], text: "Done." },
    ],
  },
  {
    id: "flaky",
    label: "Flaky, rerun to confirm",
    steps: [
      { at: ["start"], text: "A run that failed on timing." },
      { at: ["intake"], via: ["start>intake"], chips: ["get_run_summary", "get_failure_excerpt", "recall_failure"], text: "Intake fetches the summary, the first error and failure memory." },
      { at: ["log_analyst", "repo_mapper"], via: ["intake>log_analyst", "intake>repo_mapper"], chips: ["get_repo_map"], text: "Log analyst and repo mapper in parallel." },
      { at: ["investigator"], via: ["log_analyst>investigator", "repo_mapper>investigator"], text: "The investigator starts." },
      { at: ["tools"], via: ["investigator>tools"], chips: ["get_sibling_failures"], text: "Is the base branch red too? It checks the same job on the base branch." },
      { at: ["investigator"], via: ["tools>investigator"], text: "Base is green." },
      { at: ["tools"], via: ["investigator>tools"], chips: ["search_log"], text: "It searches the log for timeouts and cache misses." },
      { at: ["investigator"], via: ["tools>investigator"], text: "A timing failure after a cold cache." },
      { at: ["verdict"], via: ["investigator>verdict"], text: "Verdict: flaky, medium confidence." },
      { at: ["gate"], via: ["verdict>gate"], text: "Flaky needs log evidence. It has it: passed." },
      { at: ["panel"], via: ["gate>panel"], text: "No fix plan for flaky. The panel votes on the verdict and the rerun." },
      { at: ["propose"], via: ["panel>propose"], text: "Code's action for flaky: rerun to confirm." },
      { at: ["approval"], via: ["propose>approval"], text: "Waits for you: rerun now, simulate on the bot's fork, rerun it yourself, or reject." },
      { at: ["rerun"], via: ["approval>rerun"], text: "The failing commit runs again. It passes: new rerun evidence raises the confidence one step." },
      { at: ["end"], via: ["rerun>end"], text: "Confirmed flaky. Had the rerun failed, the agent would go back to the investigator with the new evidence." },
    ],
  },
  {
    id: "gate",
    label: "Weak evidence, refused",
    steps: [
      { at: ["start"], text: "A failure the agent can't pin down." },
      { at: ["intake"], via: ["start>intake"], chips: ["get_run_summary", "get_failure_excerpt", "recall_failure"], text: "Intake as always." },
      { at: ["log_analyst", "repo_mapper"], via: ["intake>log_analyst", "intake>repo_mapper"], chips: ["get_repo_map"], text: "Analyst and mapper in parallel." },
      { at: ["investigator"], via: ["log_analyst>investigator", "repo_mapper>investigator"], text: "The investigator looks around." },
      { at: ["tools"], via: ["investigator>tools"], chips: ["dependency_diff"], text: "It suspects a dependency and checks installed versions against the last green run." },
      { at: ["investigator"], via: ["tools>investigator"], text: "The tool errors out (logs expired): a typed error, not a crash." },
      { at: ["verdict"], via: ["investigator>verdict"], text: "The model says 'dependency' anyway, citing only the log." },
      { at: ["gate"], via: ["verdict>gate"], text: "A dependency verdict must cite dependency_diff evidence. Rejected." },
      { at: ["verdict"], via: ["gate>verdict"], text: "One retry, with the gate's errors fed back." },
      { at: ["gate"], via: ["verdict>gate"], text: "Still no proof. Downgraded to inconclusive: it would rather say 'I don't know'." },
      { at: ["panel"], via: ["gate>panel"], text: "The panel reviews the inconclusive verdict." },
      { at: ["propose"], via: ["panel>propose"], text: "Code's action for inconclusive: a report of what was checked and what was missing." },
      { at: ["approval"], via: ["propose>approval"], text: "You acknowledge it." },
      { at: ["execute"], via: ["approval>execute"], text: "A report. Nothing was written anywhere." },
      { at: ["end"], via: ["execute>end"], text: "Done." },
    ],
  },
];

const KIND_STYLE: Record<Kind, { stroke: string; tag: string }> = {
  model: { stroke: "var(--moon)", tag: "model" },
  code: { stroke: "var(--fog)", tag: "code" },
  you: { stroke: "var(--lantern)", tag: "you" },
  write: { stroke: "var(--ember)", tag: "writes" },
  end: { stroke: "var(--line)", tag: "" },
};

const MOVE_MS = 750;
const DWELL_MS = 2300;

export function AgentGraph() {
  const [scn, setScn] = useState(0);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [focus, setFocus] = useState<string | null>(null);
  const [inView, setInView] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const paths = useRef<Record<string, SVGPathElement | null>>({});
  const tokens = useRef<(SVGGElement | null)[]>([]);

  const steps = SCENARIOS[scn].steps;
  const step = steps[Math.min(i, steps.length - 1)];

  const edges = useMemo(() => Object.entries(EDGES).map(([id, spec]) => ({ id, spec, ...edgePath(spec) })), []);

  // Everything this scenario has walked so far stays faintly lit.
  const walked = useMemo(() => {
    const n = new Set<string>();
    const e = new Set<string>();
    for (const s of steps.slice(0, i + 1)) {
      s.at.forEach((x) => n.add(x));
      s.via?.forEach((x) => e.add(x));
    }
    return { n, e };
  }, [steps, i]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const io = new IntersectionObserver(([en]) => setInView(en.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Move the lantern token(s) along this step's edges.
  useEffect(() => {
    const via = step.via ?? [];
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const t0 = performance.now();
    const place = (p: number) => {
      tokens.current.forEach((g, k) => {
        if (!g) return;
        const path = via[k] ? paths.current[via[k]] : null;
        if (!path) {
          g.style.opacity = "0";
          return;
        }
        const pt = path.getPointAtLength(path.getTotalLength() * p);
        g.setAttribute("transform", `translate(${pt.x},${pt.y})`);
        g.style.opacity = p >= 1 ? "0" : "1";
      });
    };
    if (reduce || via.length === 0) {
      place(1);
      return;
    }
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / MOVE_MS);
      place(1 - Math.pow(1 - p, 2));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step, scn, i]);

  // Autoplay: next step after the dwell; pause at the end, then loop the scenario.
  useEffect(() => {
    if (!playing || !inView || focus) return;
    const last = i >= steps.length - 1;
    const id = setTimeout(() => setI(last ? 0 : i + 1), (last ? DWELL_MS * 1.6 : DWELL_MS) + MOVE_MS);
    return () => clearTimeout(id);
  }, [playing, inView, focus, i, steps.length]);

  const pick = useCallback((k: number) => {
    setScn(k);
    setI(0);
    setFocus(null);
    setPlaying(true);
  }, []);

  const go = (d: number) => {
    setFocus(null);
    setI((x) => Math.max(0, Math.min(steps.length - 1, x + d)));
  };

  const live = new Set(focus ? [focus] : step.at);
  const liveEdges = new Set(focus ? [] : (step.via ?? []));
  const liveChips = new Set(focus ? [] : (step.chips ?? []));
  const caption = focus ? NODES[focus].info : step.text;
  const captionTitle = focus
    ? NODES[focus].label
    : `Step ${i + 1} of ${steps.length} · ${step.at.map((a) => NODES[a].label).join(" ∥ ")}`;

  return (
    <section ref={wrap} aria-label="The agent graph, animated" className="mt-8">
      <div className="flex flex-wrap items-center gap-2">
        {SCENARIOS.map((s, k) => (
          <button
            key={s.id}
            onClick={() => pick(k)}
            aria-pressed={k === scn}
            className={`rounded-md border px-3 py-1 text-sm transition-colors ${
              k === scn ? "border-moon/70 bg-ash text-bone" : "border-line text-fog hover:text-bone"
            }`}
          >
            {s.label}
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <button onClick={() => go(-1)} className="rounded-md border border-line px-2.5 py-1 text-sm text-fog hover:text-bone" aria-label="Previous step">
          ◂
        </button>
        <button
          onClick={() => {
            setFocus(null);
            setPlaying((p) => !p);
          }}
          className="rounded-md border border-lantern/70 px-3 py-1 text-sm text-lantern hover:bg-lantern/10"
        >
          {playing && !focus ? "❚❚ Pause" : "▶ Play"}
        </button>
        <button onClick={() => go(1)} className="rounded-md border border-line px-2.5 py-1 text-sm text-fog hover:text-bone" aria-label="Next step">
          ▸
        </button>
      </div>

      <div className="sticky top-0 z-10 mt-3 rounded-lg border border-line bg-night/95 px-4 py-3 backdrop-blur" aria-live="polite">
        <div className="font-mono text-xs uppercase tracking-wider text-moon">{captionTitle}</div>
        <p className="mt-1 text-bone/90">{caption}</p>
        {focus && (
          <button onClick={() => setFocus(null)} className="mt-1 text-sm text-fog underline-offset-4 hover:text-bone hover:underline">
            Back to the walkthrough
          </button>
        )}
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-void/60">
        <svg viewBox="0 0 1000 1430" className="block w-full min-w-[720px]" role="img" aria-label="LangGraph nodes from intake to the fix loop, with the MCP tools on the left">
          <defs>
            <marker id="ag-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" style={{ fill: "var(--line)" }} />
            </marker>
            <marker id="ag-arrow-walk" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" style={{ fill: "#cfe0ff88" }} />
            </marker>
            <marker id="ag-arrow-live" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" style={{ fill: "var(--lantern)" }} />
            </marker>
            <filter id="ag-glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="5" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Fix loop backdrop */}
          <rect x={385} y={895} width={600} height={462} rx={16} style={{ fill: "#141a1766", stroke: "var(--line)", strokeDasharray: "2 6" }} />
          <text x={975} y={1348} textAnchor="end" className="font-mono" style={{ fill: "var(--fog)", fontSize: 12 }}>
            fix loop · up to 3 attempts · sandbox fork
          </text>

          {/* MCP server with its read-only tools */}
          <rect x={MCP.x} y={MCP.y} width={MCP.w} height={MCP_H} rx={14} style={{ fill: "var(--night)", stroke: "#cfe0ff55" }} />
          <text x={MCP.x + 14} y={MCP.y + 24} className="font-mono" style={{ fill: "var(--moon)", fontSize: 13, fontWeight: 600 }}>
            FastMCP · read-only
          </text>
          {TOOLS.map((t, k) => {
            const on = liveChips.has(t);
            return (
              <g key={t}>
                <rect
                  x={MCP.x + 10}
                  y={chipY(k)}
                  width={MCP.w - 20}
                  height={CHIP_H}
                  rx={7}
                  style={{
                    fill: on ? "#f2b5442b" : "var(--ash)",
                    stroke: on ? "var(--lantern)" : "var(--line)",
                    transition: "fill .3s, stroke .3s",
                  }}
                  filter={on ? "url(#ag-glow)" : undefined}
                />
                <text x={MCP.x + 22} y={chipY(k) + 20} className="font-mono" style={{ fill: on ? "var(--lantern)" : "var(--bone)", fontSize: 12.5 }}>
                  {t}
                </text>
              </g>
            );
          })}
          {/* Who calls the MCP server: intake directly, the investigator through the tools node */}
          <path d={`M${anchor("intake", "l", 0)[0]},120 L${MCP.x + MCP.w},120`} className="ag-edge" style={{ stroke: liveChips.size && live.has("intake") ? "var(--lantern)" : "var(--line)", strokeWidth: 1.5, fill: "none" }} />
          <path d={`M${anchor("tools", "l", 0)[0]},295 L${MCP.x + MCP.w},295`} style={{ stroke: live.has("tools") ? "var(--lantern)" : "#cfe0ff55", strokeWidth: 3, fill: "none" }} />
          <path d={`M${anchor("repo_mapper", "t", -50)[0]},${anchor("repo_mapper", "t", 0)[1]} C 630,150 300,70 ${MCP.x + MCP.w - 40},${MCP.y}`} className="ag-edge" style={{ stroke: live.has("repo_mapper") ? "var(--lantern)" : "var(--line)", strokeWidth: 1.5, fill: "none" }} />

          {/* Edges */}
          {edges.map((e) => {
            const on = liveEdges.has(e.id);
            const was = walked.e.has(e.id) && !focus;
            return (
              <g key={e.id}>
                <path
                  ref={(el) => {
                    paths.current[e.id] = el;
                  }}
                  d={e.d}
                  className={on ? "" : "ag-edge"}
                  markerEnd={`url(#${on ? "ag-arrow-live" : was ? "ag-arrow-walk" : "ag-arrow"})`}
                  style={{
                    fill: "none",
                    stroke: on ? "var(--lantern)" : was ? "#cfe0ff88" : "#3a4741",
                    strokeWidth: on ? 2.6 : 1.6,
                    transition: "stroke .3s",
                  }}
                />
                {e.spec[6] && (
                  <text x={e.mid[0] > 940 ? e.mid[0] - 8 : e.mid[0]} y={e.mid[1] - 6} textAnchor={e.mid[0] > 940 ? "end" : "middle"} style={{ fill: on ? "var(--lantern)" : "var(--fog)", fontSize: 11.5, paintOrder: "stroke", stroke: "var(--void)", strokeWidth: 4 }}>
                    {e.spec[6]}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {Object.entries(NODES).map(([id, n]) => {
            const on = live.has(id);
            const was = walked.n.has(id) && !focus;
            const ks = KIND_STYLE[n.kind];
            const w = n.w ?? W;
            const h = n.kind === "end" ? 34 : H;
            return (
              <g
                key={id}
                role="button"
                tabIndex={0}
                aria-label={`${n.label}: ${n.info}`}
                onClick={() => setFocus(id)}
                onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && setFocus(id)}
                className="cursor-pointer outline-none"
              >
                <rect
                  x={n.x - w / 2}
                  y={n.y - h / 2}
                  width={w}
                  height={h}
                  rx={n.kind === "end" ? h / 2 : 10}
                  className={on ? "ag-live" : ""}
                  filter={on ? "url(#ag-glow)" : undefined}
                  style={{
                    fill: on ? "var(--ash)" : "var(--night)",
                    stroke: on ? (n.kind === "end" ? "var(--moon)" : ks.stroke) : was ? ks.stroke : "#3a4741",
                    strokeWidth: on ? 2.4 : 1.4,
                    strokeDasharray: n.kind === "you" && !on ? "5 4" : undefined,
                    transition: "fill .3s, stroke .3s",
                  }}
                />
                {n.kind !== "end" && (
                  <circle cx={n.x - w / 2 + 12} cy={n.y - 8} r={3.5} style={{ fill: ks.stroke, opacity: on || was ? 1 : 0.55 }} />
                )}
                <text
                  x={n.kind === "end" ? n.x : n.x - w / 2 + 22}
                  y={n.kind === "end" ? n.y + 5 : n.y - 3}
                  textAnchor={n.kind === "end" ? "middle" : "start"}
                  className="font-mono"
                  style={{ fill: on ? "var(--bone)" : was ? "var(--bone)" : "#c9c2b6", fontSize: 14, fontWeight: 600 }}
                >
                  {n.label}
                </text>
                {n.sub && (
                  <text x={n.x - w / 2 + 12} y={n.y + 15} style={{ fill: "var(--fog)", fontSize: 11.5 }}>
                    {n.sub}
                  </text>
                )}
              </g>
            );
          })}

          {/* The lantern token(s): where control is right now */}
          {[0, 1].map((k) => (
            <g
              key={k}
              ref={(el) => {
                tokens.current[k] = el;
              }}
              style={{ opacity: 0, pointerEvents: "none" }}
            >
              <circle r={11} style={{ fill: "#f2b54433" }} />
              <circle r={5.5} filter="url(#ag-glow)" style={{ fill: "var(--lantern)" }} />
            </g>
          ))}
        </svg>
      </div>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-fog">
        {(["model", "code", "you", "write"] as Kind[]).map((k) => (
          <li key={k} className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: KIND_STYLE[k].stroke }} />
            {k === "model" ? "a model decides" : k === "code" ? "code decides" : k === "you" ? "waits for you (interrupt)" : "writes to GitHub (bot fork only)"}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-lantern shadow-[0_0_8px_var(--lantern)]" />
          where control is now
        </li>
        <li>Click any node for what it does.</li>
      </ul>
    </section>
  );
}
