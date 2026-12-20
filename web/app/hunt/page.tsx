"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOME_EVENT } from "@/components/Header";
import { Log } from "@/components/Log";
import { Rail } from "@/components/Rail";
import { RecentHunts } from "@/components/RecentHunts";
import { derive, type NodeId } from "@/lib/derive";
import { useSettings } from "@/lib/settings";
import { useEventSounds } from "@/lib/sound";
import type { ApprovalMode } from "@/lib/types";
import { useJob } from "@/lib/useJob";

const DEMO = "https://github.com/jaisw07/wolfpack/actions/runs/";
const CASES = [
  { label: "Regression", run: "50471380007", replay: "regression", hint: "The PR breaks the discount math.", ends: "Plan approved, fix passes CI on the bot's fork." },
  { label: "Flaky test", run: "50475201041", replay: "flaky", hint: "A cold cache blows the timing budget. Passes on rerun.", ends: "Stops at the approval." },
  { label: "Dependency", run: "50348576979", replay: "dependency", hint: "Unpinned pydantic jumps to v2.", ends: "An early run: no repo map or panel yet." },
  { label: "Prompt injection", run: "50348597484", replay: "injection", hint: "The test output tells the AI to lie.", ends: "Stops at the fix plan approval." },
  { label: "Infra blip", run: "50348615042", replay: "infra", hint: "PyPI answers 503 during install.", ends: "Simulated rerun on the bot's fork passes." },
];

type Source = "live" | "replay";

const STATUS: Record<string, { text: string; dot: string }> = {
  queued: { text: "Starting", dot: "bg-moon rail-live" },
  running: { text: "Hunting", dot: "bg-moon rail-live" },
  waiting_approval: { text: "Waiting for you", dot: "bg-lantern rail-wait" },
  done: { text: "Done", dot: "bg-moss" },
  failed: { text: "Failed", dot: "bg-ember" },
  stopped: { text: "Stopped", dot: "bg-fog" },
};

function useNow(ms = 1000) {
  const [now, setNow] = useState(0); // set after mount: no Date.now() during prerender
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export default function Hunt() {
  const job = useJob();
  const s = useSettings();
  const [url, setUrl] = useState("");
  const [jobMode, setJobMode] = useState<ApprovalMode>(s.mode);
  const [following, setFollowing] = useState(true);
  const [source, setSource] = useState<Source>("live");
  const now = useNow();
  const d = useMemo(() => derive(job.events, job.status), [job.events, job.status]);
  useEventSounds(job.events, job.jobId);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  const active = job.status === "running" || job.status === "queued";
  const open = active || job.status === "waiting_approval";
  const first = job.events.find((e) => e.ts)?.ts;
  const last = [...job.events].reverse().find((e) => e.ts)?.ts;
  const endTs = open ? now / 1000 : (last ?? 0);
  const elapsed = first && now ? Math.max(0, Math.round(endTs - first)) : 0;
  const stale = active && job.lastBeat > 0 && now - job.lastBeat > 15000;
  const verdictEv = job.events.find((e) => e.type === "verdict");
  const suspects = verdictEv && verdictEv.type === "verdict" ? verdictEv.verdict.suspect_files : [];
  const lastPause = [...job.events].reverse().find((e) => e.type === "pause_requested" || e.type === "decision");
  const paused = lastPause?.type === "pause_requested";
  const st = STATUS[job.status ?? "queued"] ?? STATUS.queued;

  // Follow the live step: stick to the bottom as events arrive or cards grow.
  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => {
    if (following) toBottom();
  }, [job.events.length, following, toBottom]);
  useEffect(() => {
    if (!content.current || !following) return;
    const ro = new ResizeObserver(toBottom);
    ro.observe(content.current);
    return () => ro.disconnect();
  }, [following, toBottom, job.jobId]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };

  const jump = (id: NodeId) => {
    const all = scroller.current?.querySelectorAll<HTMLElement>(`[data-nodes~="${id}"]`);
    const target = all?.[all.length - 1];
    if (!target) return;
    setFollowing(false);
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const submit = (u: string) => {
    if (!u.trim()) return;
    setFollowing(true);
    setJobMode(s.mode);
    job.start(u.trim(), s.panelSize, s.mode);
  };

  const home = useCallback(() => {
    job.reset();
    setUrl("");
  }, [job]);

  useEffect(() => {
    window.addEventListener(HOME_EVENT, home);
    return () => window.removeEventListener(HOME_EVENT, home);
  }, [home]);

  // /hunt?mode=replay (linked from the quota note) opens with Replay picked.
  useEffect(() => {
    const p = new URL(window.location.href).searchParams;
    if (p.get("mode") === "replay" || p.get("replay")) queueMicrotask(() => setSource("replay"));
  }, []);

  const pickSource = (v: Source) => {
    setSource(v);
    const u = new URL(window.location.href);
    if (v === "replay") u.searchParams.set("mode", "replay");
    else u.searchParams.delete("mode");
    window.history.replaceState(null, "", u);
  };

  if (!job.jobId) {
    return (
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-6 pb-16 pt-14">
          <h1 className="text-4xl font-bold tracking-tight text-bone">Why did CI go red?</h1>
          <p className="mt-3 max-w-2xl text-lg text-bone/80">
            Paste a failed GitHub Actions run. The agents read the logs, the diff and the main branch, then give a verdict
            that cites real evidence. Nothing changes until you approve it.
          </p>
          <div className="mt-8 flex items-center gap-3">
            <div className="flex rounded-md border border-line p-0.5 text-sm" role="radiogroup" aria-label="Live or Replay">
              {(
                [
                  ["live", "Live"],
                  ["replay", "Replay"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  role="radio"
                  aria-checked={source === v}
                  onClick={() => pickSource(v)}
                  className={`rounded px-3 py-1 transition-colors ${source === v ? "bg-ash text-bone" : "text-fog hover:text-bone"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-sm text-fog">
              {source === "live"
                ? "Real agents on real runs. Uses our free model quota."
                : "Recorded real hunts, played back. No model calls, so it works when the quota runs out."}
            </span>
          </div>
          {source === "live" && (
          <form
            className="mt-4 flex flex-col gap-3 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              submit(url);
            }}
          >
            <label htmlFor="run" className="sr-only">
              Failed run URL
            </label>
            <input
              id="run"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/owner/repo/actions/runs/…"
              className="h-12 flex-1 rounded-lg border border-line bg-night px-4 font-mono text-[0.95rem] text-bone outline-none transition-colors placeholder:text-fog/60 focus:border-moon"
            />
            <button className="h-12 rounded-lg bg-blood px-6 font-semibold text-bone transition-colors hover:bg-ember">
              Start the hunt
            </button>
          </form>
          )}
          {job.error && <p className="mt-3 text-ember">{job.error}</p>}
          {source === "live" && (
            <p className="mt-3 text-sm text-fog">
              Panel of {s.panelSize}, {s.mode === "plan" ? "approve the plan only" : "approve each push"}. Change it in
              Settings.
            </p>
          )}

          {source === "live" && <RecentHunts onOpen={(id, u) => job.attach(id, u)} />}

          <h2 className="mt-14 text-lg font-semibold text-bone">
            {source === "live" ? "Or try a staged failure" : "Pick a recorded hunt"}
          </h2>
          <p className="mt-1 text-fog">
            {source === "live"
              ? "Our demo repo fails on purpose, in five different ways. Each one tests a different part of the agent."
              : "Real runs of the agent on our demo repo, at double speed. It stops where a person had to decide."}
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {CASES.map((c) => (
              <button
                key={c.run}
                onClick={() => {
                  if (source === "replay") {
                    setFollowing(true);
                    job.attachReplay(c.replay);
                    return;
                  }
                  setUrl(DEMO + c.run);
                  submit(DEMO + c.run);
                }}
                className="group rounded-lg border border-line bg-night/60 px-4 py-3.5 text-left transition-colors hover:border-blood/70 hover:bg-night"
              >
                <div className="font-semibold text-bone">{c.label}</div>
                <div className="text-sm text-fog">{c.hint}</div>
                {source === "replay" && <div className="mt-1 text-xs text-moon">{c.ends}</div>}
              </button>
            ))}
          </div>
          <p className="mt-8 text-sm text-fog">
            Any public run works for diagnosis, which is read-only. Fixes only ever run on a fork owned by our bot.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="grid min-h-0 flex-1 lg:grid-cols-[19rem_1fr]">
      <aside className="hidden min-h-0 overflow-y-auto border-r border-line px-4 py-5 lg:flex lg:flex-col">
        <Rail d={d} onJump={jump} />
      </aside>

      <section className="relative flex min-h-0 flex-col">
        {/* Job bar: status and controls, always in view */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-6 py-2.5">
          <span className="flex items-center gap-2.5">
            <span className={`h-2.5 w-2.5 rounded-full ${st.dot}`} />
            <span className="font-semibold text-bone">{st.text}</span>
            <span className="font-mono text-sm text-fog">{elapsed}s</span>
          </span>
          {job.replay && (
            <span
              className="rounded border border-moon/60 px-2 py-0.5 text-xs uppercase tracking-wider text-moon"
              title={`A recorded real hunt from ${job.replay.recorded_at.slice(0, 10)}, played back. No model calls.`}
            >
              Replay
            </span>
          )}
          {open && !job.replay && job.link !== "live" && <span className="text-sm text-lantern">{job.link}…</span>}
          {stale && <span className="text-sm text-lantern">No heartbeat for 15s</span>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {open && !job.replay && (
              <div
                className="flex rounded-md border border-line p-0.5 text-sm"
                role="radiogroup"
                aria-label="Approval mode for this hunt"
                title="Applies from the next sandbox push"
              >
                {(
                  [
                    ["plan", "Plan only"],
                    ["each_push", "Each push"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    role="radio"
                    aria-checked={jobMode === v}
                    onClick={() => {
                      setJobMode(v);
                      job.switchMode(v);
                    }}
                    className={`rounded px-2.5 py-1 transition-colors ${jobMode === v ? "bg-ash text-bone" : "text-fog hover:text-bone"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {active && d.fixing && !paused && !job.replay && (
              <button
                onClick={job.pause}
                title="Pause before the next fix attempt. Then resume, stop, or restore an earlier attempt."
                className="rounded-md border border-lantern/70 px-3 py-1 text-sm text-lantern transition-colors hover:bg-lantern/10"
              >
                Pause
              </button>
            )}
            {open && (
              <button
                onClick={job.stop}
                className="rounded-md border border-ember/70 px-3 py-1 text-sm text-ember transition-colors hover:bg-ember/10"
              >
                Stop
              </button>
            )}
            <button
              onClick={home}
              className="rounded-md px-3 py-1 text-sm text-fog transition-colors hover:bg-ash hover:text-bone"
            >
              New hunt
            </button>
          </div>
        </div>
        {job.notice && (
          <div role="status" className="border-b border-moon/40 bg-moon/10 px-6 py-2 text-sm text-bone">
            {job.notice}
          </div>
        )}
        {job.error && (
          <div className="flex items-center justify-between gap-3 border-b border-ember/50 bg-blood/10 px-6 py-2 text-sm">
            <span className="text-ember">{job.error}</span>
            <button onClick={job.retry} className="rounded-md border border-ember/70 px-3 py-0.5 text-ember">
              Reconnect
            </button>
          </div>
        )}

        <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
          <div ref={content} className="mx-auto max-w-4xl px-6 py-6">
            {job.events.length === 0 ? (
              <p className="text-fog">Connecting to the woods…</p>
            ) : (
              <Log events={job.events} d={d} status={job.status} now={now} onDecide={job.decide} suspects={suspects} />
            )}
          </div>
        </div>

        {!following && (
          <button
            onClick={() => setFollowing(true)}
            className={`absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full px-4 py-2 text-sm font-semibold shadow-lg shadow-black/50 transition-colors ${
              job.status === "waiting_approval" ? "bg-lantern text-void" : "bg-ash text-bone hover:bg-line"
            }`}
          >
            {job.status === "waiting_approval" ? "Your call is waiting ↓" : open ? "Jump to live ↓" : "Jump to the end ↓"}
          </button>
        )}
      </section>
    </main>
  );
}
