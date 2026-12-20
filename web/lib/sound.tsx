"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

/**
 * All sound is synthesized with Web Audio: no files, no licenses.
 * A low wind + drone bed, and short blips for events. The browser only allows
 * audio after a user gesture, so nothing plays until unlock() runs from a click.
 */
export type Blip = "click" | "tick" | "approve" | "reject" | "pass" | "fail" | "needs" | "verdict";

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
const BED = 0.12; // ambient bed level, relative to master
const FX = 0.5; // blips level, relative to master

type Nodes = { ctx: AudioContext; master: GainNode; bed: GainNode; fx: GainNode };

function brownNoise(ctx: AudioContext, seconds = 4): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    d[i] = last * 3.5;
  }
  return buf;
}

/** Wind: brown noise through a band-pass whose centre drifts slowly. Drone: two low detuned sines. */
function startBed(n: Nodes) {
  const { ctx, bed } = n;
  const noise = ctx.createBufferSource();
  noise.buffer = brownNoise(ctx);
  noise.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 420;
  band.Q.value = 0.8;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoAmt = ctx.createGain();
  lfoAmt.gain.value = 260;
  lfo.connect(lfoAmt).connect(band.frequency);
  const gust = ctx.createOscillator(); // slow swell in loudness
  gust.frequency.value = 0.045;
  const gustAmt = ctx.createGain();
  gustAmt.gain.value = 0.35;
  const windGain = ctx.createGain();
  windGain.gain.value = 0.65;
  gust.connect(gustAmt).connect(windGain.gain);
  noise.connect(band).connect(windGain).connect(bed);

  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 240;
  const droneGain = ctx.createGain();
  droneGain.gain.value = 0.22;
  for (const f of [55, 55.4, 82.4]) {
    const o = ctx.createOscillator();
    o.type = f > 80 ? "sine" : "triangle";
    o.frequency.value = f;
    o.connect(low);
    o.start();
  }
  low.connect(droneGain).connect(bed);
  for (const s of [noise, lfo, gust]) s.start();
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
    startBed(nodes.current);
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
