"use client";

import { useEffect, useState } from "react";

/** Recent live hunts, kept in localStorage so leaving a job page never loses the way back. */
export interface SavedHunt {
  id: string;
  url: string;
  at: number; // ms since epoch, when started or last opened
  retryOf?: string; // the hunt this one retries from the start
}

const KEY = "rrh-hunts";
const MAX = 8;

export function loadHunts(): SavedHunt[] {
  try {
    const xs = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(xs) ? xs.filter((h) => h && typeof h.id === "string" && typeof h.url === "string") : [];
  } catch {
    return [];
  }
}

export function saveHunt(id: string, url: string | undefined, retryOf?: string) {
  const old = loadHunts();
  const prev = old.find((h) => h.id === id);
  const hunt: SavedHunt = { id, url: url || prev?.url || "", at: Date.now() };
  const ro = retryOf ?? prev?.retryOf;
  if (ro) hunt.retryOf = ro;
  const next = [hunt, ...old.filter((h) => h.id !== id)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: the list is a nicety */
  }
}

export function forgetHunt(id: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(loadHunts().filter((h) => h.id !== id)));
  } catch {
    /* ignore */
  }
}

export type HuntStatus = "queued" | "running" | "waiting_approval" | "done" | "failed" | "stopped" | "gone";

/** Saved hunts plus their server status. `refreshKey` refetches (the header passes the path). */
export function useHunts(api: string, refreshKey?: string) {
  const [hunts, setHunts] = useState<SavedHunt[]>([]);
  const [status, setStatus] = useState<Record<string, HuntStatus>>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const xs = loadHunts();
    queueMicrotask(() => {
      setHunts(xs);
      setLoaded(true);
    });
    xs.forEach(async (h) => {
      try {
        const r = await fetch(`${api}/jobs/${h.id}?after=999999`);
        const st = r.status === 404 ? "gone" : r.ok ? ((await r.json()).status as HuntStatus) : null;
        if (st) setStatus((s) => ({ ...s, [h.id]: st }));
      } catch {
        /* API asleep: show the hunt without a status */
      }
    });
  }, [api, refreshKey]);

  const forget = (id: string) => {
    forgetHunt(id);
    setHunts((xs) => xs.filter((x) => x.id !== id));
  };
  return { hunts, status, loaded, forget };
}
