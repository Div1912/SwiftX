"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { MascotAppSnapshot, MascotEventDetail } from "./types";

interface MascotContextValue {
  snapshot: MascotAppSnapshot;
  setSnapshot: (partial: Partial<MascotAppSnapshot>) => void;
}

const MascotCtx = createContext<MascotContextValue | null>(null);

export function useMascot() {
  const ctx = useContext(MascotCtx);
  if (!ctx) throw new Error("useMascot must be used inside MascotContextProvider");
  return ctx;
}

export function dispatchMascotEvent(detail: MascotEventDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<MascotEventDetail>("switch:mascot", { detail }));
}

export function MascotContextProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshotState] = useState<MascotAppSnapshot>({ connected: false });

  const setSnapshot = useCallback((partial: Partial<MascotAppSnapshot>) => {
    setSnapshotState((prev) => ({ ...prev, ...partial }));
  }, []);

  const value = useMemo(() => ({ snapshot, setSnapshot }), [snapshot, setSnapshot]);
  return <MascotCtx.Provider value={value}>{children}</MascotCtx.Provider>;
}
