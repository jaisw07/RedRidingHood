"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { HoodArt } from "@/components/HoodArt";
import { SoundToggle } from "@/components/SoundToggle";
import { useSound } from "@/lib/sound";

// Set after "Enter the woods": later visits to / go straight to /hunt. /?intro shows it again.
const ENTERED_KEY = "rrh-entered";

// The real failing log of the demo regression run (jaisw07/wolfpack, run 50471380007), trimmed.
const LOG: string[] = [
  "Run actions/checkout@v4",
  "Syncing repository: jaisw07/wolfpack",
  "Checking out the ref refs/remotes/pull/1/merge",
  "Run actions/setup-python@v5",
  "Successfully set up CPython (3.12.16)",
  "Run pip install -r requirements.txt",
  "Collecting pydantic<2 (from -r requirements.txt (line 1))",
  "Collecting pytest==8.3.4 (from -r requirements.txt (line 2))",
  "Downloading typing_extensions-4.16.0-py3-none-any.whl (45 kB)",
  "Downloading packaging-26.4-py3-none-any.whl (140 kB)",
  "Installing collected packages: typing-extensions, pluggy, packaging, iniconfig, pytest, pydantic",
  "Successfully installed iniconfig-2.3.1 packaging-26.4 pluggy-1.7.0 pydantic-1.10.27 pytest-8.3.4",
  "Run python -m pytest -q",
  "..F..                                                                    [100%]",
  "=================================== FAILURES ===================================",
  "________________________________ test_discount _________________________________",
  "    def test_discount():",
  ">       assert apply_discount(100.0, 10) == 90.0",
  "E       assert -900.0 == 90.0",
  "E        +  where -900.0 = apply_discount(100.0, 10)",
  "tests/test_pricing.py:7: AssertionError",
  "=========================== short test summary info ============================",
  "FAILED tests/test_pricing.py::test_discount - assert -900.0 == 90.0",
  "1 failed, 4 passed in 0.05s",
  "##[error]Process completed with exit code 1.",
  "Post job cleanup.",
  "Cleaning up orphan processes",
];
const TARGET = LOG.indexOf("E       assert -900.0 == 90.0");

type Phase = "check" | "scroll" | "sweep" | "lit" | "stamp" | "ready";

function lineTone(l: string, i: number, phase: Phase): string {
  if (i === TARGET && (phase === "lit" || phase === "stamp" || phase === "ready")) return "landing-lit text-ember";
  if (l.startsWith("##[error]") || l.startsWith("FAILED") || l.startsWith("E ")) return "text-ember/70";
  if (l.startsWith("Run ")) return "text-moon/80";
  if (l.startsWith("=") || l.startsWith("_")) return "text-fog/70";
  return "text-bone/60";
}

export default function Landing() {
  const router = useRouter();
  const sound = useSound();
  const [phase, setPhase] = useState<Phase>("check");
  const [shown, setShown] = useState(0);
  const logBox = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const played = useRef(false);

  const finish = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setShown(LOG.length);
    setPhase("ready");
  }, []);

  // Decide: skip to /hunt, show the final frame (reduced motion), or play the intro.
  useEffect(() => {
    const force = new URLSearchParams(window.location.search).has("intro");
    if (!force && localStorage.getItem(ENTERED_KEY)) {
      router.replace("/hunt");
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    queueMicrotask(() => (reduced ? finish() : setPhase("scroll")));
  }, [router, finish]);

  // 1. The log streams in.
  useEffect(() => {
    if (phase !== "scroll") return;
    if (shown >= LOG.length) {
      timers.current.push(window.setTimeout(() => setPhase("sweep"), 350));
      return;
    }
    const t = window.setTimeout(() => setShown((n) => n + 1), shown < 12 ? 55 : 95);
    timers.current.push(t);
  }, [phase, shown]);

  // Keep the newest line in view while streaming.
  useEffect(() => {
    const el = logBox.current;
    if (el && phase === "scroll") el.scrollTop = el.scrollHeight;
  }, [shown, phase]);

  // 2. The lantern beam sweeps down the log and settles on the error line.
  useEffect(() => {
    if (phase !== "sweep") return;
    const box = logBox.current;
    const line = box?.querySelector<HTMLElement>(`[data-line="${TARGET}"]`);
    const sh = shade.current;
    if (!box || !line || !sh) return finish();
    const end = line.offsetTop - box.scrollTop + line.offsetHeight / 2;
    const start = 0;
    const overshoot = Math.min(box.clientHeight - 20, end + 70);
    const t0 = performance.now();
    const D = 1700;
    let raf = 0;
    const ease = (x: number) => 1 - Math.pow(1 - x, 3);
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / D);
      // down past the line, then back onto it
      const y = p < 0.7 ? start + (overshoot - start) * ease(p / 0.7) : overshoot + (end - overshoot) * ease((p - 0.7) / 0.3);
      const x = 50 + Math.sin(now / 260) * 6 * (1 - p);
      sh.style.setProperty("--beam-y", `${y}px`);
      sh.style.setProperty("--beam-x", `${x}%`);
      if (p < 1) raf = requestAnimationFrame(step);
      else {
        setPhase("lit");
        timers.current.push(window.setTimeout(() => setPhase("stamp"), 550));
        timers.current.push(window.setTimeout(() => setPhase("ready"), 1300));
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase, finish]);

  useEffect(() => {
    if (phase === "stamp" && !played.current) {
      played.current = true;
      sound.play("verdict");
    }
  }, [phase, sound]);

  // On "ready" from a skip, park the beam on the error line.
  useEffect(() => {
    if (phase !== "ready") return;
    const box = logBox.current;
    const line = box?.querySelector<HTMLElement>(`[data-line="${TARGET}"]`);
    if (!box || !line || !shade.current) return;
    line.scrollIntoView({ block: "center" });
    shade.current.style.setProperty("--beam-y", `${line.offsetTop - box.scrollTop + line.offsetHeight / 2}px`);
    shade.current.style.setProperty("--beam-x", "50%");
  }, [phase]);

  const enter = () => {
    sound.unlock();
    sound.play("approve");
    localStorage.setItem(ENTERED_KEY, "1");
    router.push("/hunt");
  };

  if (phase === "check") return <main className="flex-1" />;

  const beamOn = phase !== "scroll";
  const stamped = phase === "stamp" || phase === "ready";
  const ready = phase === "ready";

  return (
    <main className="relative flex-1 overflow-y-auto lg:overflow-hidden" onClick={phase !== "ready" ? finish : undefined}>
      <div className="absolute right-4 top-3 z-20" onClick={(e) => e.stopPropagation()}>
        <SoundToggle />
      </div>
      <div className="mx-auto grid h-full max-w-7xl gap-10 px-6 py-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center lg:py-0">
        {/* The log, the beam and the stamp */}
        <section aria-label="A failing CI log being read" className="relative order-2 lg:order-1">
          <div className="overflow-hidden rounded-lg border border-line bg-night shadow-2xl shadow-black/50">
            <div className="flex items-center gap-3 border-b border-line px-4 py-2 text-sm text-fog">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-ember" aria-hidden />
              <span className="truncate">jaisw07/wolfpack, pull request 1: Cap discounts at 50%</span>
              <span className="ml-auto shrink-0 text-ember">failed</span>
            </div>
            <div className="relative">
              <div
                ref={logBox}
                className="h-[22rem] overflow-hidden px-4 py-3 font-mono text-[0.78rem] leading-[1.55] sm:h-[26rem]"
              >
                {LOG.slice(0, shown).map((l, i) => (
                  <div key={i} data-line={i} className={`whitespace-pre ${lineTone(l, i, phase)}`}>
                    <span className="mr-3 inline-block w-6 text-right text-fog/40 select-none">{i + 1}</span>
                    {l}
                  </div>
                ))}
              </div>
              <div
                ref={shade}
                aria-hidden
                className={`landing-shade pointer-events-none absolute inset-0 transition-opacity duration-500 ${beamOn ? "opacity-100" : "opacity-0"}`}
              />
            </div>
          </div>
          <div
            aria-hidden={!stamped}
            className={`absolute -bottom-6 right-4 sm:right-8 ${stamped ? "landing-stamp" : "invisible"}`}
          >
            <div className="rotate-[-7deg] rounded-md border-[3px] border-blood bg-void/85 px-5 py-2 text-center shadow-[0_0_30px_#c8102e44]">
              <div className="text-2xl font-bold tracking-wide text-blood">regression</div>
              <div className="text-xs text-bone/80">high confidence</div>
            </div>
          </div>
        </section>

        {/* The hood, the line, the door */}
        <section className="order-1 flex flex-col lg:order-2">
          <HoodArt className="text-[6.4px] sm:text-[9px] xl:text-[11px]" />
          <h1 className="mt-6 font-logo text-5xl leading-none text-blood sm:text-6xl">RedRidingHood</h1>
          <p className={`mt-4 max-w-md text-lg text-bone/85 transition-opacity duration-700 ${ready ? "opacity-100" : "opacity-0"}`}>
            Paste a failed GitHub Actions run. The agents find why it broke, show the log lines that prove it, and fix it
            in a sandbox fork once you say yes.
          </p>
          <div
            className={`mt-7 flex items-center gap-5 transition-opacity duration-700 ${ready ? "opacity-100" : "pointer-events-none opacity-0"}`}
          >
            <button
              data-silent
              onClick={enter}
              className="rounded-md bg-blood px-6 py-3 text-lg font-semibold text-bone shadow-[0_0_24px_#c8102e55] transition-colors hover:bg-[#de1a3a]"
            >
              Enter the woods
            </button>
            <Link href="/how" className="text-fog underline-offset-4 hover:text-bone hover:underline">
              How it works
            </Link>
          </div>
          {!ready && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                finish();
              }}
              className="mt-6 self-start text-sm text-fog hover:text-bone"
            >
              Skip intro
            </button>
          )}
        </section>
      </div>
    </main>
  );
}
