"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getRuntimeSettings, type RuntimeSettings } from "../lib/apis";

const RuntimeSettingsContext = createContext<RuntimeSettings | null | undefined>(null);

export function RuntimeSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<RuntimeSettings | null>();

  useEffect(() => {
    let active = true;
    void getRuntimeSettings().then(
      (result) => { if (active) setSettings(result); },
      () => { if (active) setSettings(null); },
    );
    return () => { active = false; };
  }, []);

  return <RuntimeSettingsContext.Provider value={settings}>{children}</RuntimeSettingsContext.Provider>;
}

export function useRuntimeSettings() {
  return useContext(RuntimeSettingsContext);
}
