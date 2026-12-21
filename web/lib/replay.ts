import type { JobEvent } from "./types";

/** A recorded real job, exported from rrh_events by api/export_replays.py (PLAN.md §11). */
export interface Recording {
  case: string;
  job_id: string;
  run_url: string;
  recorded_at: string;
  events: JobEvent[];
}

export const REPLAY_PREFIX = "replay:";

const SCALE = 0.5; // play at double speed
const MAX_GAP = 1.2; // seconds: long waits (CI, model calls) shrink to this
const MIN_GAP = 0.12;

/** Delay in seconds before each event plays, taken from the recorded gaps and squeezed. */
export function gaps(events: JobEvent[]): number[] {
  return events.map((e, i) => {
    if (i === 0) return 0;
    const prev = events[i - 1].ts;
    const gap = e.ts !== undefined && prev !== undefined ? (e.ts - prev) * SCALE : MIN_GAP;
    return Math.min(MAX_GAP, Math.max(MIN_GAP, gap));
  });
}

/** True where the player stops for the viewer: a "waiting for you" status (the last one may end the recording). */
export function isStop(events: JobEvent[], i: number): boolean {
  const e = events[i];
  return e.type === "status" && e.status === "waiting_approval";
}

/** The choice the recorded human made after the stop at index i, if the recording has one. */
export function recordedChoice(events: JobEvent[], i: number): string | null {
  for (let j = i + 1; j < events.length; j++) {
    const e = events[j];
    if (e.type === "decision") return e.choice;
    if (e.type === "approval_required") return null;
  }
  return null;
}

/**
 * Plays a recording into `emit`, with timestamps moved to now so timers read right.
 * Stops at each approval until `resume()` is called. `hold()`/`release()` pause and continue the
 * playback itself (the viewer's Pause button). `stop()` ends it for good (Restart builds a new player).
 */
export function play(
  rec: Recording,
  emit: (e: JobEvent) => void,
  onStop: (choice: string | null) => void,
  onEnd?: () => void,
) {
  const evs = rec.events;
  const delay = gaps(evs);
  let i = 0;
  let clock = Date.now() / 1000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dead = false;
  let held = false; // the viewer paused playback
  let waiting = false; // stopped at a recorded approval

  const step = () => {
    timer = null;
    if (dead || held || i >= evs.length) return;
    clock += delay[i];
    emit({ ...evs[i], ts: clock } as JobEvent);
    const stopHere = isStop(evs, i);
    i += 1;
    if (i >= evs.length) onEnd?.();
    if (stopHere) {
      waiting = true;
      onStop(recordedChoice(evs, i - 1));
      return;
    }
    schedule();
  };
  const schedule = () => {
    if (dead || held || waiting || timer || i >= evs.length) return;
    timer = setTimeout(step, delay[i] * 1000);
  };

  schedule();
  return {
    resume() {
      waiting = false;
      clock = Date.now() / 1000;
      schedule();
    },
    hold() {
      held = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    release() {
      held = false;
      clock = Date.now() / 1000;
      schedule();
    },
    stop() {
      dead = true;
      if (timer) clearTimeout(timer);
    },
  };
}
