"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ApprovalMode } from "./types";

interface Settings {
  panelSize: number;
  mode: ApprovalMode;
  setPanelSize: (n: number) => void;
  setMode: (m: ApprovalMode) => void;
}

const Ctx = createContext<Settings | null>(null);
const KEY = "rrh-settings";

/** Hunt settings, kept across reloads. Set in the header's gear menu, read when a hunt starts. */
export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [panelSize, setPanelSize] = useState(3);
  const [mode, setMode] = useState<ApprovalMode>("plan");
  const [loaded, setLoaded] = useState(false);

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

  return <Ctx.Provider value={{ panelSize, mode, setPanelSize, setMode }}>{children}</Ctx.Provider>;
}

export function useSettings(): Settings {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSettings outside SettingsProvider");
  return s;
}
