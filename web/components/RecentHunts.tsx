"use client";

import { useEffect, useState } from "react";
import { forgetHunt, loadHunts, type SavedHunt } from "@/lib/hunts";
import type { JobStatus } from "@/lib/types";
import { API } from "@/lib/useJob";

const LABEL: Record<string, { text: string; dot: string }> = {
  queued: { text: "Starting", dot: "bg-moon rail-live" },
  running: { text: "Hunting", dot: "bg-moon rail-live" },
  waiting_approval: { text: "Waiting for you", dot: "bg-lantern rail-wait" },
  done: { text: "Done", dot: "bg-moss" },
  failed: { text: "Failed", dot: "bg-ember" },
  stopped: { text: "Stopped", dot: "bg-fog" },
  gone: { text: "Gone", dot: "bg-line" },
};

function short(url: string) {
  const m = url.match(/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)/);
  return m ? `${m[1]} · run ${m[2]}` : url || "Unknown run";
}

function ago(ms: number, now: number) {
  const m = Math.round((now - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

/** Live hunts this browser started or opened. A hunt keeps running on the server when you leave it. */
export function RecentHunts({ onOpen }: { onOpen: (id: string, url: string) => void }) {
  const [hunts, setHunts] = useState<SavedHunt[]>([]);
  const [status, setStatus] = useState<Record<string, JobStatus | "gone">>({});
  const [now, setNow] = useState(0);

  useEffect(() => {
    const xs = loadHunts();
    queueMicrotask(() => {
      setHunts(xs);
      setNow(Date.now());
    });
    xs.forEach(async (h) => {
      try {
        const r = await fetch(`${API}/jobs/${h.id}?after=999999`);
        const st = r.status === 404 ? "gone" : r.ok ? ((await r.json()).status as JobStatus) : null;
        if (st) setStatus((s) => ({ ...s, [h.id]: st }));
      } catch {
        /* API asleep: show the hunt without a status */
      }
    });
  }, []);

  if (!hunts.length) return null;
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-bone">Your hunts</h2>
      <p className="mt-1 text-fog">A hunt keeps going when you leave it. Open one to pick up where it is.</p>
      <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-night/60">
        {hunts.map((h) => {
          const st = status[h.id];
          const l = st ? LABEL[st] : null;
          return (
            <li key={h.id} className="flex items-center gap-3 px-4 py-2.5">
              <button
                onClick={() => onOpen(h.id, h.url)}
                disabled={st === "gone"}
                className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
              >
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${l?.dot ?? "bg-line"}`} />
                <span className="min-w-0 flex-1 truncate font-mono text-sm text-bone">{short(h.url)}</span>
                <span className={`shrink-0 text-sm ${st === "waiting_approval" ? "text-lantern" : "text-fog"}`}>
                  {l?.text ?? "…"}
                </span>
                <span className="w-20 shrink-0 text-right text-xs text-fog">{now ? ago(h.at, now) : ""}</span>
              </button>
              <button
                onClick={() => {
                  forgetHunt(h.id);
                  setHunts((xs) => xs.filter((x) => x.id !== h.id));
                }}
                aria-label={`Remove ${short(h.url)} from this list`}
                title="Remove from this list (the hunt itself is not touched)"
                className="shrink-0 rounded px-1.5 text-fog hover:bg-ash hover:text-bone"
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
