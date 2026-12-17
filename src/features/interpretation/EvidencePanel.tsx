import { lazy, Suspense, useEffect, useState } from "react";
import { ChevronDown, Eye } from "lucide-react";
import * as api from "./api";
import type { Evidence, Item } from "./types";
import GreennessChart, { monthIndex } from "./GreennessChart";
import { monthShort, useIT } from "./strings";
import { useInterp } from "./context";
import { cx, Notice, Skeleton } from "./ui";

// The existing Street View panel of the projects workspace, viewing only, loaded on demand.
const StreetViewPanel = lazy(() => import("../projects/points/StreetViewPanel"));

/** Greenness chart + monthly pictures (evidence, allowed under every policy) and the street-level views. */
export default function EvidencePanel({ item }: { item: Item }) {
  const { t, lang } = useIT();
  const { errText } = useInterp();
  const [ev, setEv] = useState<Evidence | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sv, setSv] = useState(false);
  const hasPos = item.lon !== null && item.lat !== null;
  const satJob = item.jobs.find((j) => j.type === "satellite");

  useEffect(() => {
    setSv(false);
  }, [item.id]);
  useEffect(() => {
    let alive = true;
    setEv(null);
    setErr(null);
    if (!hasPos || !item.evidence_ready) return;
    setLoading(true);
    api
      .getEvidence(item.id)
      .then((e) => alive && setEv(e))
      .catch((e) => alive && setErr(errText(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.evidence_ready, satJob?.status, hasPos]);

  return (
    <section className="space-y-3" aria-label={t("evidence")} data-testid="evidence">
      <div className="rounded-2xl border border-[var(--ip-line)] bg-white p-3 space-y-3">
        {!hasPos ? (
          <p className="text-[14px] text-[var(--ip-muted)]">{t("evidenceNoPos")}</p>
        ) : loading ? (
          <div className="space-y-2"><Skeleton className="h-5 w-48" /><Skeleton className="h-44 w-full" /></div>
        ) : err ? (
          <Notice tone="error">{err}</Notice>
        ) : ev && ev.ready && ev.series.length ? (
          <>
            <GreennessChart evidence={ev} />
            {ev.picture_url && (
              <div className="space-y-1">
                <h4 className="text-[14px] font-bold">{t("monthlyPictures")}</h4>
                <div className="overflow-x-auto rounded-xl border border-[var(--ip-line)] bg-[var(--ip-stage)]">
                  <div className="min-w-[640px]">
                    <img src={ev.picture_url} alt={t("monthlyPictures")} className="block w-full h-auto" loading="lazy" data-testid="monthly-picture" />
                    <div className="grid text-center text-[11px] text-white/80 py-1" style={{ gridTemplateColumns: `repeat(${Math.max(ev.months.length, 1)}, minmax(0, 1fr))` }}>
                      {ev.months.map((m) => (
                        <span key={m}>{monthShort(monthIndex(m), lang)}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        ) : satJob && (satJob.status === "queued" || satJob.status === "running") ? (
          <p className="text-[14px] text-[var(--ip-muted)]" data-testid="evidence-waiting">{t("evidenceWaiting")}</p>
        ) : (
          <p className="text-[14px] text-[var(--ip-muted)]" data-testid="evidence-none">{t("evidenceNone")}</p>
        )}
      </div>
      {hasPos && (
        <div className="rounded-2xl border border-[var(--ip-line)] bg-white">
          <button
            type="button"
            className="w-full flex items-center gap-2 px-3 min-h-12 text-left rounded-2xl hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]"
            aria-expanded={sv}
            onClick={() => setSv((v) => !v)}
            data-testid="street-toggle"
          >
            <Eye size={18} aria-hidden />
            <span className="flex-1 text-[15px] font-bold">{t("streetView")}</span>
            <span className="text-[12px] text-[var(--ip-muted)] hidden sm:inline">{t("streetViewNote")}</span>
            <ChevronDown size={18} className={cx("transition-transform duration-150", sv && "rotate-180")} aria-hidden />
          </button>
          {sv && (
            <div className="px-3 pb-3">
              <Suspense fallback={<Skeleton className="h-11 w-40" />}>
                <StreetViewPanel lat={item.lat as number} lng={item.lon as number} compact />
              </Suspense>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
