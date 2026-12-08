import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../projectsApi";
import type { PointEvent } from "../types";
import { useT } from "../strings";
import { btn, cx } from "./ui";
import { PointEventLine } from "../points/PointHistory";
import { trackPending } from "../pending";

const PAGE = 10;

/**
 * Dashboard "recent activity": the project's survey log (adds, edits, pin moves, photos, deletions),
 * newest first, with "show more". Reloads whenever `refreshKey` changes (dashboard refresh).
 */
export default function ActivityCard({ projectId, refreshKey, onOpenPoint }: {
  projectId: string;
  refreshKey?: unknown;
  onOpenPoint: (pointId: string) => void;
}) {
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const [events, setEvents] = useState<PointEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const loaded = useRef(false);

  const loadFirst = useCallback(async () => {
    const mine = ++seq.current;
    try {
      // Page loading indicator: the first attempt only (answered or failed); refreshes reload silently.
      const request = api.getProjectActivity(projectId, { limit: PAGE });
      const first = !loaded.current;
      loaded.current = true;
      const rows = await (first ? trackPending("dashboard", request, { label: tRef.current("ldDashActivity") }) : request);
      if (mine !== seq.current) return;
      setEvents(rows);
      setMore(rows.length === PAGE);
      setError(null);
    } catch (err) {
      if (mine === seq.current) setError(api.toApiError(err).message);
    }
  }, [projectId]);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst, refreshKey]);

  const loadMore = async () => {
    if (!events?.length) return;
    const mine = ++seq.current;
    setLoadingMore(true);
    try {
      const rows = await trackPending("dashboard", api.getProjectActivity(projectId, { limit: PAGE, before: events[events.length - 1].id }), { label: t("ldDashActivity") });
      if (mine !== seq.current) return;
      setEvents([...events, ...rows]);
      setMore(rows.length === PAGE);
    } catch (err) {
      if (mine === seq.current) setError(api.toApiError(err).message);
    } finally {
      setLoadingMore(false);
    }
  };

  if (error && !events) {
    return (
      <p className="text-sm text-rose-700 py-2">
        {error} <button type="button" className="font-semibold underline" onClick={() => void loadFirst()}>{t("retry")}</button>
      </p>
    );
  }
  if (!events) return <p className="text-sm text-slate-500 py-2">{t("loading")}</p>;
  if (!events.length) return <p className="text-sm text-slate-500 py-2">{t("logEmptyProject")}</p>;
  return (
    <div data-testid="activity">
      <ul className="divide-y divide-slate-100">
        {events.map((e) => <PointEventLine key={e.id} event={e} showCode onOpenPoint={onOpenPoint} />)}
      </ul>
      {more && (
        <button type="button" className={cx(btn.secondary, "w-full mt-2")} onClick={() => void loadMore()} disabled={loadingMore}>
          {loadingMore ? t("loading") : t("logShowMore")}
        </button>
      )}
    </div>
  );
}
