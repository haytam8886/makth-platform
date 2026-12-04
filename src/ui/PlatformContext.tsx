"use client";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import { DEFAULT_SETTINGS, type PublicSettings } from "@/src/settings/schema";
import { api } from "./client";
const initial = {
  settings: DEFAULT_SETTINGS as PublicSettings,
  registrationAvailable: false,
  emailConfigured: false,
  paymentsConfigured: false,
  loaded: false,
};
const Context = createContext(initial);
export function PlatformProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState(initial);
  const refresh = useCallback(() => {
    api("/api/public/config")
      .then((data) =>
        setValue({
          settings: { ...DEFAULT_SETTINGS, ...data.settings },
          registrationAvailable: data.registrationAvailable,
          emailConfigured: data.emailConfigured,
          paymentsConfigured: data.paymentsConfigured,
          loaded: true,
        }),
      )
      .catch(() => setValue((previous) => ({ ...previous, loaded: true })));
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener("makth-settings-updated", refresh);
    return () => window.removeEventListener("makth-settings-updated", refresh);
  }, [refresh]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const usePlatform = () => useContext(Context);
export function reportDefaults(days: number, timeZone: string) {
  const local = (date: Date) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    return ["year", "month", "day"]
      .map((k) => parts.find((p) => p.type === k)!.value)
      .join("-");
  };
  return {
    from: local(new Date(Date.now() - (days - 1) * 86400000)),
    to: local(new Date()),
  };
}
