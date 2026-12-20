"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SoundToggle } from "@/components/SoundToggle";
import { useHunts } from "@/lib/hunts";
import { type KeyHost, useSettings } from "@/lib/settings";
import { API } from "@/lib/useJob";

const NAV = [
  { href: "/hunt", label: "Hunt" },
  { href: "/hunts", label: "Your hunts" },
  { href: "/how", label: "How it works" },
  { href: "/evals", label: "Evals" },
];

/** Back to the start of /hunt: the page listens for this, since a same-route link keeps its state. */
export const HOME_EVENT = "rrh:home";

export function Header() {
  const path = usePathname();
  const { hunts, status } = useHunts(API, path); // refetched on each page change
  const waiting = hunts.filter((h) => status[h.id] === "waiting_approval").length;
  if (path === "/") return null; // the landing page has its own chrome
  const goHome = () => {
    if (path === "/hunt") window.dispatchEvent(new Event(HOME_EVENT));
  };
  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center gap-8 border-b border-line px-6">
      <Link href="/hunt" onClick={goHome} className="font-logo text-[1.7rem] leading-none text-blood">
        RedRidingHood
      </Link>
      <nav className="flex gap-6 text-[0.95rem]">
        {NAV.map((n) => {
          const on = path === n.href;
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={n.href === "/hunt" ? goHome : undefined}
              aria-current={on ? "page" : undefined}
              className={`relative py-1 transition-colors ${on ? "text-bone" : "text-fog hover:text-bone"}`}
            >
              {n.label}
              {n.href === "/hunts" && waiting > 0 && (
                <span
                  className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-lantern px-1.5 text-xs font-semibold text-void"
                  title={`${waiting} waiting for your call`}
                >
                  {waiting}
                </span>
              )}
              {on && <span className="absolute -bottom-[13px] left-0 right-0 h-0.5 bg-blood" />}
            </Link>
          );
        })}
      </nav>
      <div className="ml-auto flex items-center gap-1">
        <SoundToggle />
        <Gear />
      </div>
    </header>
  );
}

function Gear() {
  const s = useSettings();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Hunt settings"
        className={`flex h-9 items-center gap-2 rounded-md px-3 text-sm transition-colors ${open ? "bg-ash text-bone" : "text-fog hover:bg-ash hover:text-bone"}`}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
        Settings
      </button>
      {open && (
        <div className="absolute right-0 top-11 max-h-[calc(100vh-4rem)] w-80 overflow-y-auto rounded-lg border border-line bg-night p-4 shadow-2xl shadow-black/60">
          <div className="text-[0.95rem] font-semibold text-bone">Reviewer panel</div>
          <p className="mt-0.5 text-sm text-fog">Models that vote on the verdict, each from a different family.</p>
          <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Panel size">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                role="radio"
                aria-checked={s.panelSize === n}
                onClick={() => s.setPanelSize(n)}
                className={`h-9 flex-1 rounded-md border text-sm transition-colors ${
                  s.panelSize === n ? "border-blood bg-blood/20 text-bone" : "border-line text-fog hover:text-bone"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          {s.panelSize === 1 && (
            <p className="mt-2 text-sm text-lantern">
              One reviewer shares the main model&apos;s blind spots. Two or more catch more mistakes.
            </p>
          )}
          <div className="mt-5 text-[0.95rem] font-semibold text-bone">Fix approvals</div>
          <div className="mt-2 flex flex-col gap-1.5" role="radiogroup" aria-label="Approval mode">
            {(
              [
                ["plan", "Approve the plan only", "One OK covers up to 3 sandbox pushes."],
                ["each_push", "Approve each push", "Every sandbox commit waits for you."],
              ] as const
            ).map(([v, label, hint]) => (
              <button
                key={v}
                role="radio"
                aria-checked={s.mode === v}
                onClick={() => s.setMode(v)}
                className={`rounded-md border px-3 py-2 text-left transition-colors ${
                  s.mode === v ? "border-blood bg-blood/15" : "border-line hover:bg-ash"
                }`}
              >
                <div className="text-sm text-bone">{label}</div>
                <div className="text-xs text-fog">{hint}</div>
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-fog">Applies to the next hunt. A running hunt has its own switch.</p>
          <KeysPanel />
        </div>
      )}
    </div>
  );
}

const KEY_FIELDS: { host: KeyHost; label: string; hint: string }[] = [
  { host: "gemini", label: "Gemini", hint: "Main model. Use this when our quota runs out." },
  { host: "groq", label: "Groq", hint: "Panel: gpt-oss, Qwen." },
  { host: "openrouter", label: "OpenRouter", hint: "Panel: Nemotron, GLM." },
  { host: "cerebras", label: "Cerebras", hint: "Panel, optional." },
];

/** BYO keys (PLAN.md §11): held in memory, sent with each start and approval, never saved. */
function KeysPanel() {
  const s = useSettings();
  const count = Object.values(s.keys).filter((v) => v?.trim()).length;
  return (
    <details className="group mt-5 border-t border-line pt-4" open={count > 0 || undefined}>
      <summary className="flex cursor-pointer list-none items-center justify-between text-[0.95rem] font-semibold text-bone">
        <span>Your own keys {count > 0 && <span className="ml-1 text-xs font-normal text-moss">{count} set</span>}</span>
        <span className="text-xs font-normal text-fog group-open:hidden">Optional</span>
      </summary>
      <p className="mt-1 text-xs text-fog">
        Used instead of ours for your hunts. Kept in this tab only: never saved or logged, and gone after a refresh.
      </p>
      <div className="mt-2 flex flex-col gap-2">
        {KEY_FIELDS.map((f) => (
          <label key={f.host} className="block">
            <span className="flex items-baseline justify-between text-sm text-bone">
              {f.label}
              <span className="text-xs text-fog">{f.hint}</span>
            </span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={s.keys[f.host] ?? ""}
              onChange={(e) => s.setKey(f.host, e.target.value)}
              placeholder="Paste key"
              className="mt-1 h-8 w-full rounded-md border border-line bg-void px-2 font-mono text-xs text-bone placeholder:text-fog/60 focus:border-moon focus:outline-none"
            />
          </label>
        ))}
      </div>
    </details>
  );
}
