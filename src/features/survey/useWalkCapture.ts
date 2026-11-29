import { useCallback, useEffect, useRef, useState } from "react";
import { captureConfig as config } from "./gpsConfig";
import type { SurveyGps } from "./useSurveyGps";
import {
  createWalk, isWalkReady, pauseWalk, pausedGap, recordWalkFix, resumeWalk,
  type WalkDraft,
} from "./walkCapture";
import { clearWalkDraft, readWalkDraft, writeWalkDraft } from "./walkDraftStorage";
import type { Fix } from "./captureTypes";

export function useWalkCapture(key: string, gps: SurveyGps, listening: boolean) {
  const [draft, setDraft] = useState<WalkDraft | null>(null);
  const [offered, setOffered] = useState<WalkDraft | null>(null);
  const [reading, setReading] = useState(true);
  const [storageError, setStorageError] = useState(false);
  const current = useRef<WalkDraft | null>(null);
  const writing = useRef({ sequence: 0, time: 0 });

  const persist = useCallback((next: WalkDraft) => {
    writing.current = { sequence: next.sequence, time: Date.now() };
    void writeWalkDraft(key, next).then(() => setStorageError(false), () => setStorageError(true));
  }, [key]);

  const change = useCallback((next: WalkDraft, immediate = false) => {
    if (next === current.current) return;
    current.current = next;
    setDraft(next);
    if (immediate || next.sequence - writing.current.sequence >= config.walk.rawBatch) persist(next);
  }, [persist]);

  useEffect(() => {
    let active = true;
    setReading(true);
    void readWalkDraft(key).then((saved) => {
      if (active && saved?.mode === "gps_walk" && saved.filterVersion === config.filterVersion) setOffered(saved);
    }, () => { if (active) setStorageError(true); }).finally(() => { if (active) setReading(false); });
    return () => { active = false; };
  }, [key]);

  useEffect(() => {
    if (!listening) return;
    return gps.subscribe((event) => {
      const old = current.current;
      if (!old) return;
      const now = Date.now();
      const paused = document.hidden ? pauseWalk(old, "hidden", now) : old;
      const next = recordWalkFix(paused, event, now);
      change(next, paused !== old || next.segments !== old.segments);
    });
  }, [listening, gps.subscribe, change]);

  useEffect(() => {
    if (!listening) return;
    const handleVisibility = () => {
      const old = current.current;
      if (old && document.hidden) change(pauseWalk(old, "hidden", Date.now()), true);
    };
    document.addEventListener("visibilitychange", handleVisibility);
    handleVisibility();
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      const old = current.current;
      if (old && old.sequence > writing.current.sequence) persist(old);
    };
  }, [listening, change, persist]);

  useEffect(() => {
    const old = current.current;
    if (!listening || !old) return;
    if (!pausedGap(old) && gps.now - old.lastUsableAt > config.walk.gapMs) {
      change(pauseWalk(old, "signal", gps.now), true);
    } else if (old.sequence > writing.current.sequence && gps.now - writing.current.time >= config.walk.rawBatchMs) {
      persist(old);
    }
  }, [listening, gps.now, change, persist]);

  function start(fix: Fix) {
    const now = Date.now();
    if (document.hidden || !isWalkReady(gps.recent, now)) return;
    change(recordWalkFix(createWalk(now), { fix, reason: null }, now), true);
  }

  function restore() {
    if (!offered) return;
    const now = Date.now();
    const previous = pausedGap(offered) ? resumeWalk(offered, offered.updatedAt) : offered;
    change(pauseWalk(previous, "reload", now), true);
    setOffered(null);
  }

  function discard() {
    current.current = null;
    setDraft(null);
    setOffered(null);
    void clearWalkDraft(key).then(() => setStorageError(false), () => setStorageError(true));
  }

  return { draft, offered, reading, storageError, change, start, restore, discard };
}

type WakeStatus = "active" | "inactive" | "unsupported";

export function useWalkWakeLock(active: boolean): WakeStatus {
  const [status, setStatus] = useState<WakeStatus>(
    () => typeof navigator.wakeLock?.request === "function" ? "inactive" : "unsupported",
  );
  useEffect(() => {
    if (!active || typeof navigator.wakeLock?.request !== "function") return;
    let stopped = false;
    let pending = false;
    let lock: WakeLockSentinel | undefined;

    async function acquire() {
      if (stopped || pending || document.hidden || (lock && !lock.released)) return;
      pending = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (stopped || document.hidden) {
          void next.release().catch(() => {});
          return;
        }
        lock = next;
        setStatus("active");
        next.addEventListener("release", () => {
          if (!stopped && lock === next) setStatus("inactive");
        });
      } catch {
        if (!stopped) setStatus("inactive");
      } finally {
        pending = false;
      }
    }
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", acquire);
      if (lock && !lock.released) void lock.release().catch(() => {});
      setStatus("inactive");
    };
  }, [active]);
  return status;
}
