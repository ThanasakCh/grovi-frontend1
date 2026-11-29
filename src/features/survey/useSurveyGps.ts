import { useCallback, useEffect, useRef, useState } from "react";
import { captureConfig as config } from "./gpsConfig";
import { checkFix, fresh, validCoordinate } from "./gpsMath";
import type { Fix, FixEvent } from "./captureTypes";

type GpsError = "unsupported" | "denied" | "unavailable" | "timeout" | "failed";

export function useSurveyGps(enabled: boolean) {
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  const [recent, setRecent] = useState<Fix[]>([]);
  const [position, setPosition] = useState<Fix | null>(null);
  const [error, setError] = useState<GpsError | null>(null);
  const listeners = useRef(new Set<(event: FixEvent) => void>());
  const watchGeneration = useRef(0);

  const subscribe = useCallback((listener: (event: FixEvent) => void) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);

  const retry = useCallback(() => {
    watchGeneration.current += 1;
    const time = Date.now();
    setStartedAt((old) => Math.max(time, old + 1));
    setNow(time);
    setPosition(null);
    setRecent([]);
    setError(null);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const geolocation = navigator.geolocation;
    if (!geolocation) {
      setError("unsupported");
      return;
    }
    const generation = watchGeneration.current;
    let active = true;
    let lastTimestamp = -Infinity;
    const watch = geolocation.watchPosition(({ coords, timestamp }) => {
      if (!active || generation !== watchGeneration.current) return;
      const time = Date.now();
      const fix = { lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy, timestamp: Math.floor(timestamp) };
      const reason = checkFix(fix, lastTimestamp, time);
      if (validCoordinate(fix)) setPosition(fix);
      if (!reason) {
        lastTimestamp = timestamp;
        setRecent((prev) => [...prev.filter((sample) => time - sample.timestamp <= config.wait.choicesMs), fix]);
        setError(null);
      }
      setNow(time);
      for (const listener of listeners.current) listener({ fix, reason });
    }, ({ code }) => {
      if (!active || generation !== watchGeneration.current) return;
      setError(code === 1 ? "denied" : code === 2 ? "unavailable" : code === 3 ? "timeout" : "failed");
      if (code === 1) setRecent([]);
      setPosition(null);
    }, config.watch);
    return () => {
      active = false;
      geolocation.clearWatch(watch);
    };
  }, [enabled, startedAt]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), config.clockMs);
    return () => window.clearInterval(timer);
  }, [enabled]);

  const latest = recent[recent.length - 1];
  return {
    startedAt, now, elapsedMs: Math.max(0, now - startedAt), recent, position, error,
    live: !error && latest && fresh(latest, now) ? latest : null,
    subscribe, retry,
  };
}

export type SurveyGps = ReturnType<typeof useSurveyGps>;
