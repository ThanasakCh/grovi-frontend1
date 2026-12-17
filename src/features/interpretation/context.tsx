import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import * as api from "./api";
import type { ClassList, EngineStatus } from "./types";
import { pickLang } from "./api";
import { useIT } from "./strings";
import { Toasts, useToasts } from "./ui";

interface Ctx {
  classes: ClassList | null;
  classesError: string | null;
  status: EngineStatus | null;
  refreshStatus: () => void;
  toast: (text: string, tone?: "ok" | "error" | "info") => void;
  /** The user-facing text of an error from the API (server text in the user's language). */
  errText: (e: unknown) => string;
}

const C = createContext<Ctx | null>(null);

export function InterpProvider({ children }: { children: ReactNode }) {
  const { t, lang } = useIT();
  const [classes, setClasses] = useState<ClassList | null>(null);
  const [classesError, setClassesError] = useState<string | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const { toasts, push, dismiss } = useToasts();

  const errText = useCallback(
    (e: unknown) => {
      const err = e as api.InterpError;
      if (err?.network) return t("networkError");
      return pickLang(err?.message ?? String(e), lang);
    },
    [t, lang],
  );

  const loadClasses = useCallback(() => {
    setClassesError(null);
    api.getClasses().then(setClasses).catch((e) => setClassesError(errText(e)));
  }, [errText]);

  const refreshStatus = useCallback(() => {
    api.getStatus().then(setStatus).catch(() => undefined);
  }, []);

  useEffect(() => {
    loadClasses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    refreshStatus();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshStatus();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [refreshStatus]);

  return (
    <C.Provider value={{ classes, classesError, status, refreshStatus, toast: push, errText }}>
      {children}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </C.Provider>
  );
}

export function useInterp(): Ctx {
  const c = useContext(C);
  if (!c) throw new Error("InterpProvider missing");
  return c;
}
