import Link from "next/link";

import { AgentGraph } from "@/components/AgentGraph";

const STEPS = [
  {
    title: "Read the failure",
    body: "Code fetches the run and its failing log. A cheap model boils the log down to the error while a mapper sketches the repo: its files, configs and import graph.",
  },
  {
    title: "Investigate with read-only tools",
    body: "The main model picks what to check next: log searches, the PR diff, files at the failing commit, the same job on main, dependency changes. Every result gets a server-issued evidence ID.",
  },
  {
    title: "Give a verdict code can check",
    body: "Regression, dependency, flaky, infra, pre-existing, test issue or inconclusive. The verdict must cite real evidence IDs of the right kind, or a code gate sends it back.",
  },
  {
    title: "Let other models vote",
    body: "A panel of models from different families votes on the verdict and the fix. Code counts the votes. One “unsafe” flag blocks the auto-pass and hands the call to you.",
  },
  {
    title: "You decide",
    body: "Nothing changes until you approve. Flaky and infra failures get a rerun to confirm. Code bugs get a fix plan.",
  },
  {
    title: "Fix in a sandbox",
    body: "The fixer only proposes edits. Code applies them on a fork owned by our bot, after a policy gate: no workflows, no test files unless you unlock them, no secrets. Big or off-plan patches come back to you. Real GitHub CI runs on each try, up to three, and the panel reviews the passing diff. You get a compare link and open the PR yourself.",
  },
];

const RULES = [
  ["The model proposes, code decides", "Write actions are not in the model's tool list. A separate executor runs them after the gates and your approval."],
  ["CI output is data, not instructions", "Logs and diffs are redacted and wrapped before any model sees them. A planted “approve this” in a test log changes nothing."],
  ["Failures fail safe", "Rate limits, timeouts and expired logs end in an inconclusive verdict, never a crash."],
];

export default function How() {
  return (
    <main className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 pb-20 pt-14">
        <h1 className="text-4xl font-bold tracking-tight text-bone">How the hunt works</h1>
        <AgentGraph />

        <ol className="mt-14 flex max-w-3xl flex-col">
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative pb-9 pl-12">
              {i < STEPS.length - 1 && <span aria-hidden className="absolute bottom-0 left-[11px] top-8 w-px bg-line" />}
              <span className="absolute left-0 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-blood font-mono text-xs font-bold text-bone">
                {i + 1}
              </span>
              <h2 className="text-xl font-semibold text-bone">{s.title}</h2>
              <p className="mt-1.5 max-w-[65ch] text-bone/80">{s.body}</p>
            </li>
          ))}
        </ol>

        <h2 className="mt-6 text-2xl font-semibold text-bone">Rules the code keeps</h2>
        <dl className="mt-5 grid gap-4 sm:grid-cols-3">
          {RULES.map(([t, b]) => (
            <div key={t} className="rounded-lg border border-line bg-night p-4">
              <dt className="font-semibold text-bone">{t}</dt>
              <dd className="mt-1.5 text-sm text-fog">{b}</dd>
            </div>
          ))}
        </dl>

        <Link
          href="/hunt"
          className="mt-12 inline-flex h-12 items-center rounded-lg bg-blood px-6 font-semibold text-bone transition-colors hover:bg-ember"
        >
          Start a hunt
        </Link>
        <Link href="/?intro" className="ml-6 text-fog underline-offset-4 hover:text-bone hover:underline">
          Watch the intro again
        </Link>
      </div>
    </main>
  );
}
