"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ApprovalMode } from "./types";

export const KEY_HOSTS = ["gemini", "groq", "openrouter", "cerebras"] as const;
export type KeyHost = (typeof KEY_HOSTS)[number];
export type Keys = Partial<Record<KeyHost, string>>;

interface Settings {
  panelSize: number;
  mode: ApprovalMode;
  /** The user's own model keys. Memory only: never saved, gone after a refresh (PLAN.md §11). */
  keys: Keys;
  setPanelSize: (n: number) => void;
  setMode: (m: ApprovalMode) => void;
  setKey: (host: KeyHost, value: string) => void;
}

const Ctx = createContext<Settings | null>(null);
const KEY = "rrh-settings";

/** Hunt settings, kept across reloads. Set in the header's gear menu, read when a hunt starts. */
export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [panelSize, setPanelSize] = useState(3);
  const [mode, setMode] = useState<ApprovalMode>("plan");
  const [loaded, setLoaded] = useState(false);
  const [keys, setKeys] = useState<Keys>({});
  const setKey = useCallback((host: KeyHost, value: string) => setKeys((k) => ({ ...k, [host]: value })), []);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "{}");
      queueMicrotask(() => {
        if (s.panelSize >= 1 && s.panelSize <= 5) setPanelSize(s.panelSize);
        if (s.mode === "plan" || s.mode === "each_push") setMode(s.mode);
        setLoaded(true);
      });
    } catch {
      queueMicrotask(() => setLoaded(true));
    }
  }, []);

  useEffect(() => {
    if (loaded) localStorage.setItem(KEY, JSON.stringify({ panelSize, mode }));
  }, [loaded, panelSize, mode]);

  return (
    <Ctx.Provider value={{ panelSize, mode, keys, setPanelSize, setMode, setKey }}>{children}</Ctx.Provider>
  );
}

/** Keys with a value, trimmed; undefined when there are none (the server then uses its own keys). */
export function filledKeys(keys: Keys): Keys | undefined {
  const out: Keys = {};
  for (const h of KEY_HOSTS) {
    const v = keys[h]?.trim();
    if (v) out[h] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

export function useSettings(): Settings {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSettings outside SettingsProvider");
  return s;
}
