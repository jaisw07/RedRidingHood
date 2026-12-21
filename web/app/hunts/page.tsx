"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { RetryBox } from "@/components/RetryBox";
import { type HuntStatus, saveHunt, type SavedHunt, useHunts } from "@/lib/hunts";
import { filledKeys, useSettings } from "@/lib/settings";
import { API } from "@/lib/useJob";

const LABEL: Record<HuntStatus, { text: string; dot: string }> = {
  queued: { text: "Starting", dot: "bg-moon rail-live" },
  running: { text: "Hunting", dot: "bg-moon rail-live" },
  waiting_approval: { text: "Waiting for you", dot: "bg-lantern rail-wait" },
  done: { text: "Done", dot: "bg-moss" },
  failed: { text: "Failed", dot: "bg-ember" },
  stopped: { text: "Stopped", dot: "bg-fog" },
  gone: { text: "No longer on the server", dot: "bg-line" },
};

function parts(url: string) {
  const m = url.match(/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)/);
  return m ? { repo: m[1], run: m[2] } : { repo: url || "Unknown run", run: "" };
}

function ago(ms: number, now: number) {
  const m = Math.round((now - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

/** Live hunts this browser started or opened. They keep running on the server when you leave them. */
export default function Hunts() {
  const { hunts, status, loaded, forget } = useHunts(API);
  const [now, setNow] = useState(0);
  useEffect(() => queueMicrotask(() => setNow(Date.now())), []);
  const waiting = hunts.filter((h) => status[h.id] === "waiting_approval");
  const s = useSettings();
  const router = useRouter();
  const [retryId, setRetryId] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  // A fresh hunt on the same run, with the user's note; the server stops the old one if it is still going.
  const retry = async (h: SavedHunt, note: string) => {
    setRetryError(null);
    const r = await fetch(`${API}/jobs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        run_url: h.url,
        panel_size: s.panelSize,
        approval_mode: s.mode,
        keys: filledKeys(s.keys),
        retry_of: h.id,
        note: note || undefined,
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setRetryError(d.detail ?? `HTTP ${r.status}`);
      return;
    }
    saveHunt(d.job_id, h.url, h.id);
    router.push(`/hunt?job=${d.job_id}`);
  };
  const byId = Object.fromEntries(hunts.map((h) => [h.id, h]));
  return (
    <main className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 pb-16 pt-14">
        <h1 className="text-4xl font-bold tracking-tight text-bone">Your hunts</h1>
        <p className="mt-3 text-lg text-bone/80">
          Hunts you started in this browser. A hunt keeps going when you leave it, so open one to pick up where it is.
        </p>
        {waiting.length > 0 && (
          <p className="mt-4 rounded border border-lantern/60 bg-lantern/10 px-3 py-2 text-sm text-lantern">
            {waiting.length === 1 ? "One hunt is" : `${waiting.length} hunts are`} waiting for your call.
          </p>
        )}

        {loaded && hunts.length === 0 && (
          <div className="mt-10 rounded-lg border border-dashed border-line px-6 py-10 text-center">
            <p className="text-bone">No hunts yet.</p>
            <p className="mt-1 text-fog">Start one from a failed run, or watch a recorded hunt first.</p>
            <div className="mt-5 flex justify-center gap-3">
              <Link href="/hunt" className="rounded-lg bg-blood px-5 py-2 font-semibold text-bone hover:bg-ember">
                Start a hunt
              </Link>
              <Link href="/hunt#staged" className="rounded-lg border border-line px-5 py-2 text-bone hover:bg-ash">
                Watch a recording
              </Link>
            </div>
          </div>
        )}

        {hunts.length > 0 && (
          <ul className="mt-8 divide-y divide-line rounded-lg border border-line bg-night/60">
            {hunts.map((h) => {
              const st = status[h.id];
              const l = st ? LABEL[st] : null;
              const p = parts(h.url);
              const row = (
                <>
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${l?.dot ?? "bg-line"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-sm text-bone">{p.repo}</span>
                    <span className="block text-xs text-fog">
                      {p.run && `run ${p.run} · `}
                      {now ? ago(h.at, now) : ""}
                      {h.retryOf && ` · retry of the hunt from ${byId[h.retryOf] && now ? ago(byId[h.retryOf].at, now) : "earlier"}`}
                    </span>
                  </span>
                  <span className={`shrink-0 text-sm ${st === "waiting_approval" ? "text-lantern" : "text-fog"}`}>
                    {l?.text ?? "…"}
                  </span>
                </>
              );
              return (
                <li key={h.id} className="px-2">
                  <div className="flex items-center gap-2">
                  {st === "gone" ? (
                    <span className="flex min-w-0 flex-1 items-center gap-3 px-2 py-3 opacity-60">{row}</span>
                  ) : (
                    <Link
                      href={`/hunt?job=${h.id}`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded px-2 py-3 transition-colors hover:bg-ash"
                    >
                      {row}
                    </Link>
                  )}
                  {st !== "gone" && h.url && (
                    <button
                      onClick={() => {
                        setRetryError(null);
                        setRetryId(retryId === h.id ? null : h.id);
                      }}
                      aria-expanded={retryId === h.id}
                      title="Retry this run from the start, with an optional note for the agent"
                      className="shrink-0 rounded px-2 py-1 text-sm text-fog hover:bg-ash hover:text-bone"
                    >
                      ↻ Retry
                    </button>
                  )}
                  <button
                    onClick={() => forget(h.id)}
                    aria-label={`Remove ${p.repo} run ${p.run} from this list`}
                    title="Remove from this list (the hunt itself is not touched)"
                    className="shrink-0 rounded px-2 py-1 text-fog hover:bg-ash hover:text-bone"
                  >
                    ×
                  </button>
                  </div>
                  {retryId === h.id && (
                    <div className="px-2 pb-3 pt-1">
                      <RetryBox
                        active={st === "running" || st === "queued" || st === "waiting_approval"}
                        onRetry={(note) => retry(h, note)}
                        onCancel={() => setRetryId(null)}
                      />
                      {retryError && <p className="mt-2 text-sm text-ember">{retryError}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {hunts.length > 0 && (
          <p className="mt-4 text-sm text-fog">
            Kept in this browser only, last 8. There are no accounts, so another browser starts with an empty list.
          </p>
        )}
      </div>
    </main>
  );
}
