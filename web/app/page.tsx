"use client";

import { useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

type Health = Record<string, boolean>;

export default function Home() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API}/health`)
      .then((r) => r.json())
      .then(setHealth)
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <main className="scanlines flex flex-1 flex-col items-center justify-center gap-8 p-8">
      <h1 className="font-logo text-6xl text-blood glow-red">RedRidingHood</h1>
      <p className="text-fog">Paste a failed CI run. Find why it broke. Fix it in a sandbox.</p>
      <section className="w-full max-w-md border border-blood/40 bg-night/80 p-4 font-mono text-sm">
        <div className="mb-2 text-fog">backend: {API}</div>
        {error && <div className="text-ember">unreachable: {error}</div>}
        {!health && !error && <div className="text-fog animate-pulse">waking the wolf…</div>}
        {health &&
          Object.entries(health).map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <span>{k}</span>
              <span className={v ? "text-cyan glow-cyan" : "text-ember"}>{v ? "ok" : "missing"}</span>
            </div>
          ))}
      </section>
    </main>
  );
}
