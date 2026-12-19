"use client";

import { useEffect, useId, useState } from "react";
import type { RepoMap } from "@/lib/types";
import { Panel } from "./cards";

// Mermaid is large: load it only when a map is on screen.
let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  mermaidReady ??= import("mermaid").then((m) => {
    m.default.initialize({
      startOnLoad: false,
      securityLevel: "strict", // node labels come from repo paths: untrusted
      theme: "base",
      themeVariables: {
        background: "#050507",
        primaryColor: "#0d0b0f",
        primaryTextColor: "#ede6dc",
        primaryBorderColor: "#22e5ff",
        lineColor: "#8b8189",
        fontFamily: "ui-monospace, monospace",
        fontSize: "13px",
      },
      flowchart: { htmlLabels: false },
    });
    return m.default;
  });
  return mermaidReady;
}

/** Highlight the verdict's suspect files (red) on top of the server-built chart. */
function withSuspects(chart: string, ids: Record<string, string>, suspects: string[]): string {
  const hit = new Set<string>();
  for (const s of suspects) {
    for (const [path, id] of Object.entries(ids)) if (path === s || path.endsWith("/" + s)) hit.add(id);
  }
  if (!hit.size) return chart;
  return `${chart}\n  classDef suspect stroke:#ff2b4a,stroke-width:3px,color:#ff2b4a\n${[...hit]
    .map((id) => `  class ${id} suspect`)
    .join("\n")}`;
}

function Chart({ chart }: { chart: string }) {
  const id = "rm" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadMermaid()
      .then((m) => m.render(id, chart))
      .then((r) => live && setSvg(r.svg))
      .catch((e: unknown) => live && setErr(String(e).slice(0, 200)));
    return () => {
      live = false;
    };
  }, [chart, id]);
  if (err) return <pre className="whitespace-pre-wrap font-mono text-xs text-fog">{chart}</pre>;
  if (!svg) return <div className="animate-pulse font-mono text-xs text-fog">drawing the import graph…</div>;
  // mermaid's strict mode sanitizes the SVG it returns
  return <div className="overflow-x-auto [&_svg]:max-w-none" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function RepoMapCard({ map, suspects = [] }: { map: RepoMap; suspects?: string[] }) {
  const chart = map.mermaid ? withSuspects(map.mermaid, map.node_ids, suspects) : null;
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-widest text-fog">repo map</span>
        <span className="font-mono text-sm text-bone">
          {map.repo}@{map.sha.slice(0, 7)}
        </span>
        <span className="font-mono text-xs text-fog">
          {map.stack} · {map.files} files{map.py_files ? ` · ${map.py_files} .py` : ""}
          {map.cached ? " · cached" : ""}
        </span>
      </div>
      {map.notes.map((n) => (
        <div key={n} className="mt-1 text-xs text-amber-200">
          {n}
        </div>
      ))}
      <div className="mt-3 text-xs uppercase tracking-widest text-fog">
        nav.md <span className="normal-case tracking-normal">({map.nav_source})</span>
      </div>
      <div className="mt-1 whitespace-pre-wrap text-sm text-bone/95">{map.nav}</div>
      {chart ? (
        <>
          <div className="mt-3 text-xs uppercase tracking-widest text-fog">
            import graph{" "}
            <span className="normal-case tracking-normal">
              (A → B: A imports B; dashed = tests{suspects.length ? "; red = suspect files from the verdict" : ""})
            </span>
          </div>
          <div className="mt-2 border border-fog/20 bg-void/70 p-2">
            <Chart chart={chart} />
          </div>
        </>
      ) : (
        <div className="mt-3 text-xs text-fog">
          No import graph: the full map covers Python only. Config files:{" "}
          {map.configs.join(", ") || "none found"}
        </div>
      )}
    </Panel>
  );
}
