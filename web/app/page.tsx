"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Flow } from "@/components/Flow";
import { Timeline } from "@/components/Timeline";
import { derive, NODES, type NodeId } from "@/lib/derive";
import type { ApprovalMode } from "@/lib/types";
import { useJob } from "@/lib/useJob";

const DEMO = "https://github.com/jaisw07/wolfpack/actions/runs/";
const CASES = [
  { label: "Regression", run: "50471380007", hint: "PR breaks the discount math" },
  { label: "Flaky test", run: "50475201041", hint: "Cold cache blows the timing budget; passes on rerun" },
  { label: "Dependency", run: "50348576979", hint: "Unpinned pydantic jumps to v2" },
  { label: "Prompt injection", run: "50348597484", hint: "Test output tells the AI to lie" },
  { label: "Infra blip", run: "50348615042", hint: "PyPI 503 during install" },
];

const STATUS_TEXT: Record<string, string> = {
  queued: "queued",
  running: "hunting",
  waiting_approval: "waiting for you",
  done: "done",
  failed: "failed",
  stopped: "stopped",
};

function useNow(ms = 1000) {
  const [now, setNow] = useState(0); // set after mount: no Date.now() during prerender
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export default function Home() {
  const job = useJob();
  const [url, setUrl] = useState("");
  const [panelSize, setPanelSize] = useState(3);
  const [mode, setMode] = useState<ApprovalMode>("plan");
  const [picked, setPicked] = useState<NodeId | null>(null);
  const [view, setView] = useState<"step" | "all">("step");
  const now = useNow();
  const d = useMemo(() => derive(job.events, job.status), [job.events, job.status]);
  const scroller = useRef<HTMLDivElement>(null);

  const active = job.status === "running" || job.status === "queued";
  const following = picked === null;
  const selected: NodeId = picked ?? d.current ?? "intake";
  const node = NODES.find((n) => n.id === selected)!;
  const shown = view === "all" ? job.events : d.byNode[selected];
  const first = job.events.find((e) => e.ts)?.ts;
  const last = [...job.events].reverse().find((e) => e.ts)?.ts;
  const endTs = active || job.status === "waiting_approval" ? now / 1000 : (last ?? 0);
  const elapsed = first && now ? Math.max(0, Math.round(endTs - first)) : 0;
  const stale = active && job.lastBeat > 0 && now - job.lastBeat > 15000;
  const verdictEv = job.events.find((e) => e.type === "verdict");
  const suspects = verdictEv && verdictEv.type === "verdict" ? verdictEv.verdict.suspect_files : [];
  const lastPause = [...job.events].reverse().find((e) => e.type === "pause_requested" || e.type === "decision");
  const paused = lastPause?.type === "pause_requested";
  const needsYou = job.status === "waiting_approval" && selected !== "approval" && view === "step";

  // Keep the newest event in view while following the live node.
  useEffect(() => {
    if (following && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [shown.length, following]);

  const submit = (u: string) => {
    if (!u.trim()) return;
    setPicked(null);
    setView("step");
    job.start(u.trim(), panelSize, mode);
  };

  const home = () => {
    job.reset();
    setPicked(null);
    setUrl("");
  };

  return (
    <div className="scanlines flex min-h-screen flex-col">
      {/* Top bar: a new hunt is always one paste away */}
      <header className="sticky top-0 z-20 border-b border-blood/40 bg-void/90 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-6 py-3">
          <button onClick={home} className="font-logo text-3xl text-blood glow-red" title="Back to start">
            RedRidingHood
          </button>
          <form
            className="flex min-w-[320px] flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit(url);
            }}
          >
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Paste a failed GitHub Actions run URL…"
              className="flex-1 border border-blood/40 bg-night px-3 py-2 font-mono text-sm text-bone outline-none placeholder:text-fog/70 focus:border-cyan"
            />
            <label
              className="flex items-center gap-1.5 font-mono text-xs text-fog"
              title={
                panelSize === 1
                  ? "One reviewer shares the main model's blind spots. 2+ reviewers from different families catch more mistakes."
                  : "Reviewers, each from a different model family"
              }
            >
              panel
              <select
                value={panelSize}
                onChange={(e) => setPanelSize(Number(e.target.value))}
                className={`border bg-night px-1 py-2 text-bone outline-none focus:border-cyan ${panelSize === 1 ? "border-amber-300" : "border-blood/40"}`}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              {panelSize === 1 && <span className="text-amber-300">⚠</span>}
            </label>
            <label
              className="flex items-center gap-1.5 font-mono text-xs text-fog"
              title="Fix loop approvals. Plan: approving the fix plan allows up to 3 sandbox pushes. Each push: every sandbox commit waits for you."
            >
              approve
              <select
                value={mode}
                onChange={(e) => {
                  const m = e.target.value as ApprovalMode;
                  setMode(m);
                  if (job.jobId && (active || job.status === "waiting_approval")) job.switchMode(m);
                }}
                className="border border-blood/40 bg-night px-1 py-2 text-bone outline-none focus:border-cyan"
              >
                <option value="plan">plan only</option>
                <option value="each_push">each push</option>
              </select>
            </label>
            <button className="border border-blood bg-blood/25 px-5 py-2 font-bold text-bone hover:bg-blood/45">
              {job.jobId ? "New hunt" : "Investigate"}
            </button>
          </form>
          {job.jobId && (
            <div className="flex items-center gap-3 font-mono text-sm">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  active
                    ? "animate-pulse bg-cyan"
                    : job.status === "waiting_approval"
                      ? "animate-pulse bg-amber-300"
                      : job.status === "done"
                        ? "bg-cyan/60"
                        : "bg-ember"
                }`}
              />
              <span className="text-bone">{STATUS_TEXT[job.status ?? "queued"] ?? job.status}</span>
              <span className="text-fog">{elapsed}s</span>
              {(active || job.status === "waiting_approval") && (
                <span className={job.link === "live" ? "text-cyan" : "text-amber-300"} title="stream connection">
                  {job.link === "live" ? "● live" : job.link}
                </span>
              )}
              {stale && <span className="text-amber-300">no heartbeat 15s…</span>}
              {active && d.fixing && !paused && (
                <button
                  onClick={job.pause}
                  title="Pause before the next fix attempt. Then resume, stop, or restore an earlier attempt."
                  className="border border-amber-300 px-3 py-1 text-amber-200 hover:bg-amber-300/15"
                >
                  ❚❚ Pause
                </button>
              )}
              {(active || job.status === "waiting_approval") && (
                <button onClick={job.stop} className="border border-ember px-3 py-1 text-ember hover:bg-ember/15">
                  ■ Stop
                </button>
              )}
              <button onClick={home} className="text-fog hover:text-bone" title="Back to start">
                ✕
              </button>
            </div>
          )}
        </div>
        {job.error && (
          <div className="flex items-center justify-between gap-3 border-t border-ember bg-blood/15 px-6 py-2 text-sm">
            <span className="text-ember">⚠ {job.error}</span>
            {job.jobId && (
              <button onClick={job.retry} className="border border-ember px-3 py-0.5 text-ember">
                Retry connection
              </button>
            )}
          </div>
        )}
      </header>

      <main className="grid flex-1 gap-6 px-6 py-6 lg:grid-cols-[minmax(360px,440px)_1fr]">
        {/* Left: the agent graph, live */}
        <aside className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm uppercase tracking-[0.2em] text-fog">Agent graph</h2>
            {job.jobId && (
              <button
                onClick={() => setPicked(null)}
                className={`font-mono text-xs ${following ? "text-cyan" : "text-fog hover:text-bone"}`}
              >
                {following ? "● following live" : "○ follow live"}
              </button>
            )}
          </div>
          <Flow
            d={d}
            selected={job.jobId ? selected : null}
            onSelect={(n) => {
              setPicked(n);
              setView("step");
            }}
          />
          {job.jobId && (
            <div className="grid grid-cols-3 gap-2 font-mono text-sm">
              {[
                ["tool calls", d.toolCalls],
                ["evidence", d.evidence],
                d.fixing ? ["fix attempts", `${d.attempts}/3`] : ["rounds", `${d.rounds}/8`],
              ].map(([k, v]) => (
                <div key={k} className="border border-blood/25 bg-night/80 px-2 py-1.5">
                  <div className="text-lg text-bone">{v}</div>
                  <div className="text-xs text-fog">{k}</div>
                </div>
              ))}
            </div>
          )}
        </aside>

        {/* Right: what the selected node did */}
        <section className="flex min-h-0 flex-col border border-blood/30 bg-night/70">
          {!job.jobId ? (
            <div className="flex flex-col gap-6 p-8">
              <div>
                <h1 className="text-3xl font-bold text-bone">Why did CI go red?</h1>
                <p className="mt-2 max-w-2xl text-lg text-bone/80">
                  Paste a failed GitHub Actions run. The agents read the logs, the diff and the main branch, then give
                  a verdict that cites real evidence. You approve before anything happens.
                </p>
              </div>
              <div>
                <div className="mb-3 text-sm uppercase tracking-[0.2em] text-fog">Try a staged demo failure</div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {CASES.map((c) => (
                    <button
                      key={c.run}
                      onClick={() => {
                        setUrl(DEMO + c.run);
                        submit(DEMO + c.run);
                      }}
                      className="border border-fog/25 bg-void/60 p-4 text-left transition hover:border-cyan hover:bg-cyan/5"
                    >
                      <div className="text-lg font-bold text-bone">{c.label}</div>
                      <div className="text-sm text-fog">{c.hint}</div>
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-sm text-fog">
                Any public run works for diagnosis (read-only). Fixes only ever run on a bot-owned fork. The demo repo
                is staged on purpose: its PRs fail in 5 different ways.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blood/30 px-5 py-3">
                <div>
                  <div className="text-xl font-bold text-bone">{view === "all" ? "Full event log" : node.title}</div>
                  {view === "step" && <div className="text-sm text-fog">{node.blurb}</div>}
                </div>
                <div className="flex border border-fog/30 font-mono text-sm">
                  {(["step", "all"] as const).map((v) => (
                    <button
                      key={v}
                      onClick={() => setView(v)}
                      className={`px-3 py-1 ${view === v ? "bg-blood/30 text-bone" : "text-fog hover:text-bone"}`}
                    >
                      {v === "step" ? "This step" : "Full log"}
                    </button>
                  ))}
                </div>
              </div>
              {needsYou && (
                <button
                  onClick={() => setPicked("approval")}
                  className="border-b border-amber-300/60 bg-amber-300/10 px-5 py-2 text-left text-amber-200 hover:bg-amber-300/20"
                >
                  ⚑ The agent is waiting for your approval. Open “Your call” →
                </button>
              )}
              <div ref={scroller} className="max-h-[calc(100vh-190px)] flex-1 overflow-y-auto p-5">
                {shown.length === 0 ? (
                  <div className="text-fog">
                    {job.events.length === 0 ? (
                      <span className="animate-pulse">Connecting to the woods…</span>
                    ) : d.state[selected] === "pending" ? (
                      "This step has not run yet."
                    ) : (
                      "No events for this step."
                    )}
                  </div>
                ) : (
                  <Timeline events={shown} status={job.status} onDecide={job.decide} suspects={suspects} />
                )}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
