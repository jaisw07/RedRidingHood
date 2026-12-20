"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveHunt } from "./hunts";
import { filledKeys, useSettings } from "./settings";
import { play, REPLAY_PREFIX, type Recording } from "./replay";
import type { ApprovalMode, JobEvent, JobStatus } from "./types";

export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const TERMINAL: JobStatus[] = ["done", "failed", "stopped"];

async function post<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail ?? `HTTP ${r.status}`);
  return data as T;
}

/**
 * One job: start it, stream its events over SSE, reconnect after a refresh (job id in the URL),
 * and fall back to polling if the stream keeps failing.
 * Replay mode plays a recorded real job from /replays/<case>.json instead (PLAN.md §11): no API calls.
 */
export function useJob() {
  const [jobId, setJobId] = useState<string | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [link, setLink] = useState<"idle" | "live" | "reconnecting" | "polling">("idle");
  const [lastBeat, setLastBeat] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [replay, setReplay] = useState<Omit<Recording, "events"> | null>(null);
  const lastSeq = useRef(0);
  const player = useRef<ReturnType<typeof play> | null>(null);
  const replayChoice = useRef<string | null | undefined>(undefined); // undefined: not stopped
  const es = useRef<EventSource | null>(null);
  // BYO keys go with every start and resume, read at call time (never stored, never in the URL).
  const { keys } = useSettings();
  const keysRef = useRef(keys);
  useEffect(() => {
    keysRef.current = keys;
  }, [keys]);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const ingest = useCallback((e: JobEvent) => {
    setLastBeat(Date.now());
    if (e.type === "heartbeat") {
      setStatus(e.status);
      return;
    }
    if (e.type === "status" || e.type === "end") setStatus(e.status);
    if (e.seq !== undefined) {
      if (e.seq <= lastSeq.current) return;
      lastSeq.current = e.seq;
    }
    if (e.type !== "end") setEvents((xs) => [...xs, e]);
  }, []);

  const closeAll = useCallback(() => {
    player.current?.stop();
    player.current = null;
    replayChoice.current = undefined;
    es.current?.close();
    es.current = null;
    if (pollTimer.current) clearInterval(pollTimer.current);
    pollTimer.current = null;
  }, []);

  const poll = useCallback(
    (id: string) => {
      setLink("polling");
      const tick = async () => {
        try {
          const r = await fetch(`${API}/jobs/${id}?after=${lastSeq.current}`);
          const d = await r.json();
          (d.events as JobEvent[]).forEach(ingest);
          setStatus(d.status);
          if (TERMINAL.includes(d.status)) closeAll();
        } catch {
          /* keep polling */
        }
      };
      tick();
      pollTimer.current = setInterval(tick, 3000);
    },
    [ingest, closeAll],
  );

  const connect = useCallback(
    (id: string) => {
      closeAll();
      let failures = 0;
      const src = new EventSource(`${API}/jobs/${id}/events?after=${lastSeq.current}`);
      es.current = src;
      src.onopen = () => {
        failures = 0;
        setLink("live");
      };
      src.onmessage = (m) => {
        const e = JSON.parse(m.data) as JobEvent;
        ingest(e);
        if (e.type === "end") {
          src.close();
          setLink("idle");
        }
      };
      src.onerror = () => {
        failures += 1;
        setLink("reconnecting");
        if (failures >= 4) {
          src.close();
          poll(id);
        }
      };
    },
    [closeAll, ingest, poll],
  );

  const clear = useCallback(
    (id: string, param: "job" | "replay", value: string) => {
      closeAll();
      lastSeq.current = 0;
      setEvents([]);
      setStatus(null);
      setError(null);
      setNotice(null);
      setReplay(null);
      setJobId(id);
      const url = new URL(window.location.href);
      url.searchParams.delete("job");
      url.searchParams.delete("replay");
      url.searchParams.set(param, value);
      window.history.replaceState(null, "", url);
    },
    [closeAll],
  );

  const attach = useCallback(
    (id: string, runUrl?: string) => {
      clear(id, "job", id);
      saveHunt(id, runUrl);
      connect(id);
    },
    [clear, connect],
  );

  const attachReplay = useCallback(
    async (caseId: string) => {
      clear(REPLAY_PREFIX + caseId, "replay", caseId);
      try {
        const r = await fetch(`/replays/${encodeURIComponent(caseId)}.json`);
        if (!r.ok) throw new Error(`No recording called "${caseId}"`);
        const rec = (await r.json()) as Recording;
        const { events: evs, ...meta } = rec;
        setReplay(meta);
        setLink("live");
        player.current = play(
          { ...rec, events: evs },
          (e) => {
            setLastBeat(Date.now());
            if (e.type === "status") setStatus(e.status);
            setEvents((xs) => [...xs, e]);
          },
          (choice) => {
            replayChoice.current = choice;
          },
        );
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    },
    [clear],
  );

  // Reconnect to a job (or restart a replay) after a page refresh.
  useEffect(() => {
    const params = new URL(window.location.href).searchParams;
    const id = params.get("job");
    const rep = params.get("replay");
    // The job id lives in the URL (an external store), so read it after mount.
    if (id) queueMicrotask(() => attach(id));
    else if (rep) queueMicrotask(() => attachReplay(rep));
    return closeAll;
  }, [attach, attachReplay, closeAll]);

  // The run URL arrives on the first status event; keep it with the saved hunt.
  useEffect(() => {
    if (!jobId || jobId.startsWith(REPLAY_PREFIX)) return;
    const first = events.find((e) => e.type === "status" && e.run_url);
    if (first && first.type === "status") saveHunt(jobId, first.run_url);
  }, [jobId, events]);

  const start = useCallback(
    async (runUrl: string, panelSize?: number, approvalMode: ApprovalMode = "plan") => {
      setError(null);
      try {
        const { job_id } = await post<{ job_id: string }>("/jobs", {
          run_url: runUrl,
          panel_size: panelSize,
          approval_mode: approvalMode,
          keys: filledKeys(keysRef.current),
        });
        attach(job_id, runUrl);
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    },
    [attach],
  );

  const decide = useCallback(
    async (choice: string, note?: string) => {
      if (!jobId) return;
      setError(null);
      if (replay) {
        const rec = replayChoice.current;
        if (rec === undefined) return;
        if (rec === null) {
          setNotice("The recording ends here. Switch to Live to take it further.");
          return;
        }
        replayChoice.current = undefined;
        setNotice(rec === choice ? null : `Replay follows the recorded choice: ${rec.replaceAll("_", " ")}.`);
        player.current?.resume();
        return;
      }
      try {
        await post(`/jobs/${jobId}/resume`, { choice, note, keys: filledKeys(keysRef.current) });
        if (!es.current && !pollTimer.current) connect(jobId);
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    },
    [jobId, connect, replay],
  );

  const stop = useCallback(async () => {
    if (!jobId) return;
    if (replay) {
      player.current?.stop();
      player.current = null;
      replayChoice.current = undefined;
      setStatus("stopped");
      setEvents((xs) => [...xs, { type: "stopped", text: "You stopped the replay.", ts: Date.now() / 1000 }]);
      return;
    }
    try {
      await post(`/jobs/${jobId}/stop`);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, [jobId, replay]);

  const pause = useCallback(async () => {
    if (!jobId) return;
    if (replay) {
      setNotice("Pause works on live hunts. This one is a recording.");
      return;
    }
    try {
      await post(`/jobs/${jobId}/pause`);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, [jobId, replay]);

  // Switch the approval mode mid-run; it applies from the next sandbox push.
  const switchMode = useCallback(
    async (mode: ApprovalMode) => {
      if (!jobId || replay) return;
      try {
        await post(`/jobs/${jobId}/mode`, { approval_mode: mode });
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    },
    [jobId, replay],
  );

  const reset = useCallback(() => {
    closeAll();
    setJobId(null);
    setEvents([]);
    setStatus(null);
    setLink("idle");
    setError(null);
    setNotice(null);
    setReplay(null);
    lastSeq.current = 0;
    const url = new URL(window.location.href);
    url.searchParams.delete("job");
    url.searchParams.delete("replay");
    window.history.replaceState(null, "", url);
  }, [closeAll]);

  return {
    jobId,
    events,
    status,
    link,
    lastBeat,
    error,
    notice,
    replay,
    start,
    attach,
    attachReplay,
    decide,
    stop,
    pause,
    switchMode,
    reset,
    retry: () => (replay ? attachReplay(replay.case) : jobId && connect(jobId)),
  };
}
