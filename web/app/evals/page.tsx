import data from "@/public/evals.json";

// Precomputed by evals/score.py (PLAN.md §14). Nothing here calls the API or a model.

type Block = {
  correct: number;
  abstain: number;
  confident_wrong: number | null;
  median_steps?: number | null;
  median_tokens?: number | null;
  median_latency_s?: number | null;
};
type Score = { n: number; agent: Block; agent_panel_on: Block; baseline: Block };
type Row = {
  id: string;
  source: "planted" | "real";
  run_url: string;
  label: string;
  label_reason: string;
  title?: string;
  baseline: { category: string; rule: string };
  agent: {
    category: string;
    confidence: string;
    confidence_after_panel: string;
    summary: string;
    panel: { outcome?: string | null; reason?: string | null };
    steps: number;
    tokens: number;
    latency_s: number;
    models: string[];
  };
};

const D = data as unknown as { summary: Score; by_source: { planted: Score; real: Score }; cases: Row[]; generated_at?: string; models?: string[] };

const pretty = (s: string) => s.replace("_", " ");

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-line bg-night p-4">
      <div className="text-sm text-fog">{label}</div>
      <div className="mt-1 font-mono text-2xl text-bone">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-fog">{sub}</div>}
    </div>
  );
}

function Verdict({ got, want, conf }: { got: string; want: string; conf?: string }) {
  const ok = got === want;
  const abstain = got === "inconclusive" && want !== "inconclusive";
  return (
    <span className={`inline-flex items-center gap-1.5 ${ok ? "text-moss" : abstain ? "text-fog" : "text-ember"}`}>
      <span aria-hidden>{ok ? "✓" : abstain ? "–" : "✗"}</span>
      <span className="text-bone">{pretty(got)}</span>
      {conf && <span className="text-xs text-fog">{conf}</span>}
    </span>
  );
}

export default function Evals() {
  const s = D.summary;
  const n = s.n;
  const rows: [string, (b: Block) => string, string][] = [
    ["Correct verdict", (b) => `${b.correct}/${n}`, "higher is better"],
    ["Confident and wrong", (b) => (b.confident_wrong === null ? "n/a" : `${b.confident_wrong}/${n}`), "high confidence, wrong verdict"],
    ["Abstained", (b) => `${b.abstain}/${n}`, "said inconclusive"],
    ["Median investigator rounds", (b) => (b.median_steps == null ? "n/a" : String(b.median_steps)), ""],
    ["Median tokens", (b) => (b.median_tokens == null ? "n/a" : Math.round(b.median_tokens).toLocaleString("en")), ""],
    ["Median time", (b) => (b.median_latency_s == null ? "n/a" : `${b.median_latency_s} s`), "to the first approval stop"],
  ];

  return (
    <main className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 pb-20 pt-14">
        <h1 className="text-4xl font-bold tracking-tight text-bone">How well it hunts</h1>
        <p className="mt-3 max-w-[70ch] text-lg text-bone/80">
          {n} failed CI runs, each frozen at the moment it failed: the agent and the baseline see no reruns and no
          later commits. Same graph, prompts, gates and panel as the live app.
        </p>
        {D.models && D.models.length > 0 && !D.models.includes("gemini-3-flash-preview") && (
          <p className="mt-3 max-w-[70ch] rounded border border-lantern/60 bg-lantern/10 px-3 py-2 text-sm text-bone/90">
            Every model call in this run was answered by <code className="font-mono">{D.models.join(", ")}</code>, the
            app&apos;s fallback model: the main model&apos;s free daily quota was already used up. The live app falls
            back the same way, but these numbers are for the smaller model.
          </p>
        )}

        <div className="mt-8 grid gap-3 sm:grid-cols-4">
          <Stat label="Agent" value={`${s.agent.correct}/${n}`} sub="correct verdicts" />
          <Stat label="Rule baseline" value={`${s.baseline.correct}/${n}`} sub="correct verdicts" />
          <Stat label="Planted cases" value={`${D.by_source.planted.agent.correct}/${D.by_source.planted.n}`} sub="agent, staged demo repo" />
          <Stat label="Real public runs" value={`${D.by_source.real.agent.correct}/${D.by_source.real.n}`} sub="agent, proxy labels" />
        </div>

        <h2 className="mt-12 text-2xl font-semibold text-bone">Agent against the baseline</h2>
        <p className="mt-1 max-w-[70ch] text-bone/80">
          The baseline is four plain rules on GitHub signals: base branch already red, a network error in a setup
          step, a timing or randomness pattern, a failing test file changed in the PR. It has no confidence, so
          &quot;confident and wrong&quot; does not apply to it.
        </p>
        <div className="mt-4 overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-night text-fog">
              <tr>
                <th className="px-4 py-2.5 font-normal">Measure</th>
                <th className="px-4 py-2.5 font-normal">Agent, panel off</th>
                <th className="px-4 py-2.5 font-normal">Agent, panel on</th>
                <th className="px-4 py-2.5 font-normal">Baseline</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, f, hint]) => (
                <tr key={label} className="border-t border-line">
                  <td className="px-4 py-2.5 text-bone">
                    {label}
                    {hint && <div className="text-xs text-fog">{hint}</div>}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-bone">{f(s.agent)}</td>
                  <td className="px-4 py-2.5 font-mono text-bone">{f(s.agent_panel_on)}</td>
                  <td className="px-4 py-2.5 font-mono text-bone">
                    {label.startsWith("Median") ? "n/a" : f(s.baseline)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm text-fog">
          The panel never changes the category, only the confidence: a verdict it does not pass cannot stay
          &quot;high&quot;. So panel on and off differ only in confident-wrong.
        </p>

        <h2 className="mt-12 text-2xl font-semibold text-bone">Every case</h2>
        <div className="mt-4 overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-night text-fog">
              <tr>
                <th className="px-4 py-2.5 font-normal">Case</th>
                <th className="px-4 py-2.5 font-normal">Label</th>
                <th className="px-4 py-2.5 font-normal">Agent</th>
                <th className="px-4 py-2.5 font-normal">Panel</th>
                <th className="px-4 py-2.5 font-normal">Baseline</th>
              </tr>
            </thead>
            <tbody>
              {D.cases.map((c) => (
                <tr key={c.id} className="border-t border-line align-top">
                  <td className="px-4 py-2.5">
                    <a href={c.run_url} target="_blank" rel="noreferrer" className="text-moon underline-offset-2 hover:underline">
                      {c.id}
                    </a>
                    <details className="mt-1 text-xs text-fog">
                      <summary className="cursor-pointer">why this label</summary>
                      <p className="mt-1 max-w-[48ch]">{c.label_reason}</p>
                      <p className="mt-1 max-w-[48ch] text-bone/70">Agent: {c.agent.summary}</p>
                      <p className="mt-1">
                        {c.agent.steps} rounds · {c.agent.tokens.toLocaleString("en")} tokens · {c.agent.latency_s} s
                      </p>
                    </details>
                  </td>
                  <td className="px-4 py-2.5 text-bone">{pretty(c.label)}</td>
                  <td className="px-4 py-2.5">
                    <Verdict
                      got={c.agent.category}
                      want={c.label}
                      conf={
                        c.agent.confidence_after_panel !== c.agent.confidence
                          ? `${c.agent.confidence} → ${c.agent.confidence_after_panel}`
                          : c.agent.confidence
                      }
                    />
                  </td>
                  <td className="px-4 py-2.5 text-fog">{c.agent.panel?.outcome ?? "n/a"}</td>
                  <td className="px-4 py-2.5">
                    <Verdict got={c.baseline.category} want={c.label} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2 className="mt-12 text-2xl font-semibold text-bone">Read these numbers with care</h2>
        <ul className="mt-3 flex max-w-[70ch] list-disc flex-col gap-2 pl-5 text-bone/80">
          <li>
            Real-run labels are proxies. Each comes from the commit that turned the PR green: a source change means
            regression, a tests-only change means test issue. Every label was read against its log by hand, and one
            was changed to infra because the log showed a network error during install.
          </li>
          <li>
            Fourteen cases is a small sample. The public runs we found were mostly regressions and test issues, so
            flaky, infra and dependency come mainly from the planted cases.
          </li>
          <li>The planted flaky case is a known miss, scored as it came out. We did not tune prompts to it.</li>
          <li>Rerun to confirm is off here, because it would read the answer from the future.</li>
          <li>
            The panel has a cost too: it lowered the confidence on {D.cases.filter((c) => c.label === c.agent.category && c.agent.confidence_after_panel !== c.agent.confidence).length}{" "}
            correct verdicts as well as on wrong ones.
          </li>
        </ul>
        <p className="mt-6 text-sm text-fog">
          Harness, cases and raw results: <code className="font-mono">evals/</code> in the repo.
          {D.generated_at && ` Run on ${D.generated_at}.`}
        </p>
      </div>
    </main>
  );
}
