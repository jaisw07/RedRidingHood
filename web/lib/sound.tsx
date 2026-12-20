"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

/**
 * Background: a looped ambient track (public/audio/ambient.mp3), played quiet and low-passed into a hum.
 * Blips for events are synthesized with Web Audio. The browser only allows
 * audio after a user gesture, so nothing plays until unlock() runs from a click.
 */
export type Blip = "click" | "hover" | "tick" | "approve" | "reject" | "pass" | "fail" | "needs" | "verdict";

interface Sound {
  muted: boolean;
  volume: number; // 0..1
  unlocked: boolean;
  setMuted: (m: boolean) => void;
  setVolume: (v: number) => void;
  unlock: () => void;
  play: (b: Blip) => void;
}

const Ctx = createContext<Sound | null>(null);
const KEY = "rrh-sound";
const BED = 0.14; // the track is loud (RMS about -17 dBFS); this puts it near -38 dBFS at default volume
const BED_LOWPASS_HZ = 1600; // takes the edge off: a hum, not music in your face
const BED_FADE_S = 6;
const TRACK = "/audio/ambient.mp3";
const FX = 0.5; // blips level, relative to master

type Nodes = { ctx: AudioContext; master: GainNode; bed: GainNode; fx: GainNode; track?: HTMLAudioElement };

/** The ambient track, looped, through a gentle low-pass, fading in. Streams: no full decode up front. */
function startBed(n: Nodes): HTMLAudioElement {
  const { ctx, bed } = n;
  const el = new Audio(TRACK);
  el.loop = true;
  el.preload = "auto";
  el.crossOrigin = "anonymous";
  const src = ctx.createMediaElementSource(el);
  const soften = ctx.createBiquadFilter();
  soften.type = "lowpass";
  soften.frequency.value = BED_LOWPASS_HZ;
  soften.Q.value = 0.5;
  const fade = ctx.createGain();
  fade.gain.setValueAtTime(0, ctx.currentTime);
  fade.gain.linearRampToValueAtTime(1, ctx.currentTime + BED_FADE_S);
  src.connect(soften).connect(fade).connect(bed);
  void el.play().catch(() => {}); // blocked until a gesture; unlock() runs from one
  return el;
}

/** One enveloped note. */
function note(n: Nodes, freq: number, at: number, dur: number, type: OscillatorType = "sine", peak = 0.6, toFreq?: number) {
  const { ctx, fx } = n;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (toFreq) o.frequency.exponentialRampToValueAtTime(toFreq, at + dur);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(fx);
  o.start(at);
  o.stop(at + dur + 0.05);
}

const BLIPS: Record<Blip, (n: Nodes, t: number) => void> = {
  click: (n, t) => note(n, 1400, t, 0.045, "sine", 0.25, 900),
  hover: (n, t) => note(n, 2600, t, 0.018, "triangle", 0.07, 2000), // a faint clicky tick
  tick: (n, t) => note(n, 2200, t, 0.03, "triangle", 0.12),
  approve: (n, t) => {
    note(n, 523.25, t, 0.16, "triangle", 0.5);
    note(n, 783.99, t + 0.09, 0.24, "triangle", 0.5);
  },
  reject: (n, t) => {
    note(n, 392, t, 0.16, "triangle", 0.45);
    note(n, 261.63, t + 0.1, 0.28, "triangle", 0.45);
  },
  pass: (n, t) => [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(n, f, t + i * 0.08, 0.35, "sine", 0.4)),
  fail: (n, t) => {
    note(n, 110, t, 0.5, "sine", 0.8, 70); // thud
    note(n, 233.08, t + 0.05, 0.45, "triangle", 0.3);
    note(n, 246.94, t + 0.05, 0.45, "triangle", 0.3); // minor second rub
  },
  needs: (n, t) => {
    note(n, 880, t, 0.5, "sine", 0.35);
    note(n, 1318.5, t + 0.12, 0.6, "sine", 0.25);
  },
  verdict: (n, t) => {
    note(n, 196, t, 0.7, "triangle", 0.45);
    note(n, 293.66, t, 0.7, "sine", 0.3);
    note(n, 392, t + 0.06, 0.8, "sine", 0.25);
  },
};

export function SoundProvider({ children }: { children: React.ReactNode }) {
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.6);
  const [unlocked, setUnlocked] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const nodes = useRef<Nodes | null>(null);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "{}");
      queueMicrotask(() => {
        if (typeof s.muted === "boolean") setMuted(s.muted);
        if (typeof s.volume === "number" && s.volume >= 0 && s.volume <= 1) setVolume(s.volume);
        setLoaded(true);
      });
    } catch {
      queueMicrotask(() => setLoaded(true));
    }
  }, []);

  useEffect(() => {
    if (loaded) localStorage.setItem(KEY, JSON.stringify({ muted, volume }));
  }, [loaded, muted, volume]);

  // Master level follows mute/volume, with a short ramp so it never clicks.
  useEffect(() => {
    const n = nodes.current;
    if (!n) return;
    n.master.gain.setTargetAtTime(muted ? 0 : volume, n.ctx.currentTime, 0.15);
  }, [muted, volume, unlocked]);

  const unlock = useCallback(() => {
    if (nodes.current) {
      void nodes.current.ctx.resume();
      void nodes.current.track?.play().catch(() => {});
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    const bed = ctx.createGain();
    bed.gain.value = BED;
    bed.connect(master);
    const fx = ctx.createGain();
    fx.gain.value = FX;
    fx.connect(master);
    nodes.current = { ctx, master, bed, fx };
    nodes.current.track = startBed(nodes.current);
    void ctx.resume();
    setUnlocked(true);
  }, []);

  // Later visits skip the splash: the first click anywhere unlocks audio.
  useEffect(() => {
    if (unlocked) return;
    const once = () => unlock();
    window.addEventListener("pointerdown", once, { once: true });
    window.addEventListener("keydown", once, { once: true });
    return () => {
      window.removeEventListener("pointerdown", once);
      window.removeEventListener("keydown", once);
    };
  }, [unlocked, unlock]);

  const play = useCallback(
    (b: Blip) => {
      const n = nodes.current;
      if (!n || muted || n.ctx.state !== "running") return;
      BLIPS[b](n, n.ctx.currentTime + 0.01);
    },
    [muted],
  );

  // A soft click for every button press, app-wide.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest("button, a[href]");
      if (el && !el.hasAttribute("data-silent")) play("click");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [play]);

  // A faint tick when the pointer moves onto a button or link (mouse only, not touch).
  useEffect(() => {
    let last: Element | null = null;
    let at = 0;
    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const el = (e.target as HTMLElement | null)?.closest("button:not(:disabled), a[href], [role=radio]") ?? null;
      if (el === last) return;
      last = el;
      if (!el || el.hasAttribute("data-silent")) return;
      const now = performance.now();
      if (now - at < 60) return; // sweeping across a row stays a soft patter, not a buzz
      at = now;
      play("hover");
    };
    document.addEventListener("pointerover", onOver);
    return () => document.removeEventListener("pointerover", onOver);
  }, [play]);

  return (
    <Ctx.Provider value={{ muted, volume, unlocked, setMuted, setVolume, unlock, play }}>{children}</Ctx.Provider>
  );
}

export function useSound(): Sound {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSound outside SoundProvider");
  return s;
}

const RANK: Blip[] = ["needs", "fail", "pass", "verdict", "reject", "approve", "tick"];

type Ev = { type: string; choice?: string; passed?: boolean; status?: string | null };

function blipFor(e: Ev): Blip | null {
  switch (e.type) {
    case "approval_required":
      return "needs";
    case "decision":
      return e.choice === "reject" || e.choice === "stop" ? "reject" : "approve";
    case "ci_result":
    case "rerun_result":
      return e.passed ? "pass" : "fail";
    case "fix_result":
      return e.status === "passed" ? "pass" : "fail";
    case "verdict":
      return "verdict";
    case "error":
      return "fail";
    case "tool_result":
      return "tick";
    default:
      return null;
  }
}

/** One blip per batch of new job events. History (first load, reconnect replay) stays silent. */
export function useEventSounds(events: Ev[], jobId: string | null) {
  const { play } = useSound();
  const seen = useRef<{ job: string | null; n: number }>({ job: null, n: 0 });
  useEffect(() => {
    const s = seen.current;
    if (s.job !== jobId || events.length < s.n) {
      seen.current = { job: jobId, n: events.length };
      return;
    }
    const fresh = events.slice(s.n);
    s.n = events.length;
    if (fresh.length === 0 || fresh.length > 6) return;
    const blips = fresh.map(blipFor).filter((b): b is Blip => b !== null);
    const best = RANK.find((r) => blips.includes(r));
    if (best) play(best);
  }, [events, jobId, play]);
}
