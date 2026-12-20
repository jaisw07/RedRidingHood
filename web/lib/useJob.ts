"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
 */
export function useJob() {
  const [jobId, setJobId] = useState<string | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [link, setLink] = useState<"idle" | "live" | "reconnecting" | "polling">("idle");
  const [lastBeat, setLastBeat] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const lastSeq = useRef(0);
  const es = useRef<EventSource | null>(null);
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

  const attach = useCallback(
    (id: string) => {
      lastSeq.current = 0;
      setEvents([]);
      setStatus(null);
      setError(null);
      setJobId(id);
      const url = new URL(window.location.href);
      url.searchParams.set("job", id);
      window.history.replaceState(null, "", url);
      connect(id);
    },
    [connect],
  );

  // Reconnect to a job after a page refresh.
  useEffect(() => {
    const id = new URL(window.location.href).searchParams.get("job");
    // The job id lives in the URL (an external store), so read it after mount.
    if (id) queueMicrotask(() => attach(id));
    return closeAll;
  }, [attach, closeAll]);

  const start = useCallback(
    async (runUrl: string, panelSize?: number, approvalMode: ApprovalMode = "plan") => {
      setError(null);
      try {
        const { job_id } = await post<{ job_id: string }>("/jobs", {
          run_url: runUrl,
          panel_size: panelSize,
          approval_mode: approvalMode,
        });
        attach(job_id);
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
      try {
        await post(`/jobs/${jobId}/resume`, { choice, note });
        if (!es.current && !pollTimer.current) connect(jobId);
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    },
    [jobId, connect],
  );

  const stop = useCallback(async () => {
    if (!jobId) return;
    try {
      await post(`/jobs/${jobId}/stop`);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, [jobId]);

  const pause = useCallback(async () => {
    if (!jobId) return;
    try {
      await post(`/jobs/${jobId}/pause`);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, [jobId]);

  // Switch the approval mode mid-run; it applies from the next sandbox push.
  const switchMode = useCallback(
    async (mode: ApprovalMode) => {
      if (!jobId) return;
      try {
        await post(`/jobs/${jobId}/mode`, { approval_mode: mode });
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    },
    [jobId],
  );

  const reset = useCallback(() => {
    closeAll();
    setJobId(null);
    setEvents([]);
    setStatus(null);
    setLink("idle");
    lastSeq.current = 0;
    const url = new URL(window.location.href);
    url.searchParams.delete("job");
    window.history.replaceState(null, "", url);
  }, [closeAll]);

  return { jobId, events, status, link, lastBeat, error, start, decide, stop, pause, switchMode, reset, retry: () => jobId && connect(jobId) };
}
