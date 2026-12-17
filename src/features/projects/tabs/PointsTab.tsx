import { useDeferredValue, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownUp, Camera, CloudCheck, CloudUpload, Filter, ImageOff, MapPin, Megaphone, Pentagon, Search, Spline, X } from "lucide-react";
import { useT } from "../strings";
import { ALL_SURVEY_TYPES, fmtDate, fmtTime, isShape, photoCount, pointChainage, pointDay, thumbOf } from "../format";
import { fmtArea, fmtLength } from "../map/measure";
import { areaKmText } from "../points/AreaFigures";
import type { Point, PointType } from "../types";
import { useWorkspace } from "../workspace";
import { useAuth } from "../../../contexts/AuthContext";
import { trackPending } from "../pending";
import { btn, Chip, cx, EmptyState, ErrorBox, inputCls, Sheet, useIsWide } from "../components/ui";
import { AppSelect } from "@/components/ui/AppSelect";
import { PlaceholderBlocks } from "../components/PageProgress";
import { PointDetailBody, ReviewChip, SegmentBadge, TypeBadge, UrgentMark, reportSummary } from "../points/PointDetail";
import PointForm from "../points/PointForm";
import ReportForm from "../points/ReportForm";
import { JOB_STYLE } from "../points/jobStyle";
import { AddFab } from "../components/AddFab";
import {
  REVIEW_STATUSES, REVIEW_STATUS_LABELS, isMine, isReport, pick, pointTypeLabel, reviewStatusOf, useAccess, type ReviewStatus,
} from "../reportTypes";

interface Filters {
  q: string;
  type: PointType | "report" | "";
  segment: string;
  day: string;
  photos: boolean;
  /** SPEC-B: review status (editor and up). */
  review: ReviewStatus | "";
  sort: "chainage" | "time";
}

/** Which kind of item the list shows (the switch above the list). */
type Kind = "all" | "survey" | "report";

const EMPTY_FILTERS: Filters = { q: "", type: "", segment: "", day: "", photos: false, review: "", sort: "chainage" };

export default function PointsTab() {
  const { t, lang } = useT();
  const { project, points, pointsTruncated, pointsError, reloadPoints, queue } = useWorkspace();
  const { user } = useAuth();
  const access = useAccess();
  const hasFab = access.can.create_survey_point || access.can.create_report;
  // SPEC-B section 2 / 8: editor and up see survey points and others' pending reports (with a review filter);
  // a contributor sees "my reports" and the approved ones and gets the report form only; a viewer reads.
  const staff = access.can.see_others_pending;
  // Review R7: what is shown follows the caller's role.
  const ownLists = !staff && access.role === "contributor";
  // Roles that see reports only (contributor, guest) read "รายการ", not "จุด", in the count line.
  const reportsOnly = useWorkspace().access.can.see_internal_points === false;
  const [view, setView] = useState<"mine" | "approved">("mine");
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const wide = useIsWide();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  // "ทั้งหมด | จุดสำรวจ | แจ้งปัญหา" above the list, for roles that see both kinds; remembered per project for
  // this browser tab. Not part of the filter sheet ("ล้างตัวกรอง" leaves it). The map keeps its own layer.
  const showKind = !reportsOnly;
  const kindKey = `grovi:points-kind:${project.id}`;
  const [kindStored, setKindStored] = useState<Kind>(() => {
    try {
      const v = sessionStorage.getItem(kindKey);
      return v === "survey" || v === "report" ? v : "all";
    } catch {
      return "all";
    }
  });
  const kind: Kind = showKind ? kindStored : "all";
  const setKind = (k: Kind) => {
    setKindStored(k);
    try {
      sessionStorage.setItem(kindKey, k);
    } catch {
      /* private mode: kept for this page only */
    }
    // A sheet choice that cannot match the new kind would empty the list without saying why.
    setFilters((f) => ({ ...f, type: k === "report" ? "" : f.type, review: k === "survey" ? "" : f.review }));
  };
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [adding, setAdding] = useState<null | "survey" | "report">(null);
  const [editing, setEditing] = useState<Point | null>(null);
  const q = useDeferredValue(filters.q);
  const selectedId = params.get("point");
  const segments = project.settings.segments ?? [];

  const days = useMemo(() => [...new Set((points ?? []).map(pointDay))].filter(Boolean).sort().reverse(), [points]);
  const queuedPhotos = useMemo(() => {
    const m = new Map<string, number>();
    queue.items.forEach((i) => i.point_id && m.set(i.point_id, (m.get(i.point_id) ?? 0) + i.photos.length));
    return m;
  }, [queue.items]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = (points ?? []).filter((p) => {
      if (ownLists && (view === "mine" ? !isMine(p, user?.id) : reviewStatusOf(p) !== "approved")) return false;
      if (kind === "survey" && isReport(p)) return false;
      if (kind === "report" && !isReport(p)) return false;
      if (filters.type && (p.point_type as string) !== filters.type) return false;
      if (filters.review && reviewStatusOf(p) !== filters.review) return false;
      if (filters.segment && p.segment_key !== filters.segment) return false;
      if (filters.day && pointDay(p) !== filters.day) return false;
      if (filters.photos && photoCount(p) === 0) return false;
      if (needle) {
        const hay = [p.code, p.title, p.notes, p.attributes?.informant, p.attributes?.outfall_source, p.attributes?.structure_kind, reportSummary(p, lang)]
          .filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    out.sort((a, b) =>
      filters.sort === "time"
        ? b.observed_at.localeCompare(a.observed_at)
        : (a.chainage_m ?? Number.POSITIVE_INFINITY) - (b.chainage_m ?? Number.POSITIVE_INFINITY) || a.code.localeCompare(b.code, undefined, { numeric: true }),
    );
    return out;
  }, [points, filters, q, ownLists, view, user?.id, lang, kind]);
  const pendingCount = useMemo(() => (points ?? []).filter((p) => reviewStatusOf(p) === "pending").length, [points]);
  const kindCounts = useMemo(() => {
    const all = points ?? [];
    const report = all.filter(isReport).length;
    return { all: all.length, survey: all.length - report, report };
  }, [points]);

  const activeCount = [filters.type, filters.segment, filters.day, filters.photos, filters.review].filter(Boolean).length;
  const selected = useMemo(() => points?.find((p) => p.id === selectedId) ?? null, [points, selectedId]);
  const select = (id: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("point", id);
      else next.delete("point");
      return next;
    });
  const showOnMap = (p: Point) => navigate(`/Grovi-cropmonitoring/projects/${project.id}/map?point=${p.id}`);
  const pendingNew = queue.items.filter((i) => !i.point_id);

  const filterControls = (
    <div className="space-y-4">
      {/* Survey types only ("แจ้งปัญหา" is the switch above the list), and only while survey points are shown. */}
      {showKind && kind !== "report" && (
        <div className="space-y-2" data-testid="type-filter">
          <div className="text-sm font-semibold text-slate-800">{t("filterType")}</div>
          <div className="flex flex-wrap gap-2">
            <Chip active={!filters.type} onClick={() => setFilters((f) => ({ ...f, type: "" }))}>{t("all")}</Chip>
            {ALL_SURVEY_TYPES.map((k) => (
              <Chip key={k} active={filters.type === k} onClick={() => setFilters((f) => ({ ...f, type: f.type === k ? "" : k }))}>
                {pointTypeLabel(k, lang)}
              </Chip>
            ))}
          </div>
        </div>
      )}
      {/* The review status belongs to problem reports only. */}
      {staff && kind !== "survey" && (
        <div className="space-y-2" data-testid="review-filter">
          <div className="text-sm font-semibold text-slate-800">{t("ptReportReviewFilter")}</div>
          <div className="flex flex-wrap gap-2">
            <Chip active={!filters.review} onClick={() => setFilters((f) => ({ ...f, review: "" }))}>{t("all")}</Chip>
            {REVIEW_STATUSES.map((s) => (
              <Chip key={s} active={filters.review === s} onClick={() => setFilters((f) => ({ ...f, review: f.review === s ? "" : s }))}>
                {s === "pending" ? t("ptPendingCount", { n: pendingCount }) : pick(REVIEW_STATUS_LABELS[s], lang)}
              </Chip>
            ))}
          </div>
        </div>
      )}
      {segments.length > 0 && (
        <div className="space-y-2">
          <div className="text-sm font-semibold text-slate-800">{t("filterSegment")}</div>
          <div className="flex flex-wrap gap-2">
            <Chip active={!filters.segment} onClick={() => setFilters((f) => ({ ...f, segment: "" }))}>{t("all")}</Chip>
            {segments.map((s) => (
              <Chip key={s.key} active={filters.segment === s.key} color={s.color} onClick={() => setFilters((f) => ({ ...f, segment: f.segment === s.key ? "" : s.key }))}>
                {s.name}
              </Chip>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1.5">
          <span className="block text-sm font-semibold text-slate-800">{t("filterDay")}</span>
          <AppSelect
            value={filters.day}
            onChange={(day) => setFilters((f) => ({ ...f, day }))}
            data-testid="filter-day"
            options={[{ value: "", label: t("allDays") }, ...days.map((d) => ({ value: d, label: fmtDate(d, lang) }))]}
          />
        </label>
        <div className="space-y-1.5">
          <span className="block text-sm font-semibold text-slate-800">{t("photosLabel")}</span>
          <Chip active={filters.photos} onClick={() => setFilters((f) => ({ ...f, photos: !f.photos }))}>
            <Camera size={16} /> {t("hasPhotos")}
          </Chip>
        </div>
      </div>
    </div>
  );

  const listPane = (
    <div className="flex flex-col min-h-full">
      <div className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur px-3 pt-3 pb-2 space-y-2 border-b border-slate-200">
        {ownLists && (
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1" role="tablist" aria-label={t("tab_reports")} data-testid="own-lists">
            {(["mine", "approved"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cx("min-h-11 rounded-lg text-sm font-semibold", view === v ? "bg-white shadow text-emerald-800" : "text-slate-600")}
              >
                {v === "mine" ? t("ptMine") : t("ptApproved")}
              </button>
            ))}
          </div>
        )}
        {staff && pendingCount > 0 && kind !== "survey" && (
          <button
            type="button"
            onClick={() => setFilters((f) => ({ ...f, review: f.review === "pending" ? "" : "pending" }))}
            aria-pressed={filters.review === "pending"}
            data-testid="pending-quick"
            className={cx(
              "w-full min-h-11 rounded-xl border px-3 text-sm font-semibold flex items-center justify-between gap-2",
              filters.review === "pending" ? "border-amber-500 bg-amber-100 text-amber-950" : "border-amber-300 bg-amber-50 text-amber-900",
            )}
          >
            <span>{t("ptPendingCount", { n: pendingCount })}</span>
            {filters.review === "pending" && <X size={16} aria-hidden />}
          </button>
        )}
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              className={cx(inputCls, "pl-10")}
              placeholder={t("searchPoints")}
              aria-label={t("search")}
              value={filters.q}
              onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
            />
          </div>
          <button type="button" className={cx(btn.iconBordered, "relative")} onClick={() => setFiltersOpen(true)} aria-label={t("filtersTitle")}>
            <Filter size={18} />
            {activeCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">{activeCount}</span>
            )}
          </button>
          <button
            type="button"
            className={btn.iconBordered}
            onClick={() => setFilters((f) => ({ ...f, sort: f.sort === "chainage" ? "time" : "chainage" }))}
            aria-label={filters.sort === "chainage" ? t("sortTime") : t("sortChainage")}
            title={filters.sort === "chainage" ? t("sortChainage") : t("sortTime")}
          >
            <ArrowDownUp size={18} />
          </button>
        </div>
        {showKind && (
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1" role="radiogroup" aria-label={t("kindSwitch")} data-testid="kind-switch">
            {(["all", "survey", "report"] as const).map((k) => {
              const on = kind === k;
              const Icon = k === "all" ? null : JOB_STYLE[k].Icon;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setKind(k)}
                  data-kind={k}
                  className={cx(
                    "min-h-11 min-w-0 rounded-lg px-1 text-[13px] sm:text-sm font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
                    !on && "text-slate-700 hover:bg-white/60",
                    on && k === "all" && "bg-white shadow text-slate-900",
                    on && k === "survey" && "bg-emerald-700 shadow text-white",
                    on && k === "report" && "bg-orange-700 shadow text-white",
                  )}
                >
                  {Icon && <Icon size={15} className={cx("shrink-0", !on && (k === "survey" ? "text-emerald-700" : "text-orange-700"))} aria-hidden />}
                  {/* Never cut off: on a very narrow screen the count wraps under the label instead. */}
                  <span className="min-w-0 text-center tabular-nums break-words">
                    {t(k === "all" ? "kindAll" : k === "survey" ? "kindSurvey" : "kindReport", { n: kindCounts[k] })}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex items-center gap-2 text-xs text-slate-600 min-h-6 flex-wrap">
          {/* Not loaded (yet, or failed) is not "0 points". */}
          <span aria-live="polite">{points === null ? (pointsError ? t("pointsNotLoaded") : t("loading")) : t(reportsOnly || kind === "report" ? "itemsCount" : "pointsCount", { n: list.length })}</span>
          <span>· {filters.sort === "chainage" ? t("sortChainage") : t("sortTime")}</span>
          {activeCount > 0 && (
            <button type="button" className="ml-auto inline-flex items-center gap-1 font-semibold text-emerald-700 min-h-8" onClick={() => setFilters((f) => ({ ...EMPTY_FILTERS, q: f.q, sort: f.sort }))}>
              <X size={14} /> {t("clearFilters")}
            </button>
          )}
        </div>
      </div>

      <div className="p-3 space-y-2 flex-1">
        {pointsError && <ErrorBox message={pointsError} onRetry={() => trackPending("shell", reloadPoints(), { label: t("ldPoints") })} />}
        {pointsTruncated && (
          <p role="status" data-testid="points-truncated" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {t("pointsTruncated")}
          </p>
        )}
        {pendingNew.map((i) => (
          <div key={i.client_id} className="rounded-2xl border border-dashed border-amber-400 bg-amber-50 p-3 flex items-center gap-3">
            <CloudUpload size={22} className="text-amber-700 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900 flex items-center gap-2">
                {t("newPoint")} <TypeBadge type={i.payload.point_type} />
              </div>
              <div className="text-xs text-amber-900">
                {t(`queueStatus_${i.status}` as "queueStatus_pending")} · {fmtTime(i.payload.observed_at, lang)}
                {i.photos.length > 0 && ` · ${t("queuePhotosLeft", { n: i.photos.length })}`}
              </div>
            </div>
          </div>
        ))}
        {points === null && !pointsError && <PlaceholderBlocks rows={5} />}
        {ownLists && points && list.length === 0 && activeCount === 0 && !q.trim() && pendingNew.length === 0 && (
          <EmptyState icon={<Megaphone size={24} />} title={view === "mine" ? t("ptMineEmpty") : t("ptApprovedEmpty")} />
        )}
        {!ownLists && points && points.length === 0 && pendingNew.length === 0 && (
          <EmptyState icon={<MapPin size={24} />} title={t("noPoints")} hint={access.can.create_survey_point ? t("noPointsHint") : undefined} />
        )}
        {points && points.length > 0 && list.length === 0 && (!ownLists || activeCount > 0 || q.trim()) && (
          <EmptyState
            icon={<Search size={22} />}
            title={t("noMatch")}
            action={
              <button type="button" className={btn.secondary} onClick={() => setFilters(EMPTY_FILTERS)}>
                {t("clearFilters")}
              </button>
            }
          />
        )}
        {/* With the "+" button, the cards keep a right gutter for it, so it never sits on a card's photo. */}
        <ul className={cx("space-y-2", hasFab && "pr-[3.25rem]")} data-testid="points-list">
          {list.map((p) => (
            <li key={p.id}>
              <PointCard point={p} selected={p.id === selectedId} onOpen={() => select(p.id)} queuedPhotos={queuedPhotos.get(p.id) ?? 0} />
            </li>
          ))}
        </ul>
      </div>

      {/* The same "+" menu as on the map (one job: that job's button only), at the bottom right of the list. */}
      {hasFab && (
        <div className="sticky bottom-0 z-10 flex justify-end px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 pointer-events-none">
          <AddFab
            compact
            className="relative pointer-events-auto"
            jobs={[...(access.can.create_survey_point ? (["survey"] as const) : []), ...(access.can.create_report ? (["report"] as const) : [])]}
            testIds={{ fab: "add-fab", survey: "add-survey", report: "add-report" }}
            // Areas are drawn on the map tab only (this list offers the two point jobs).
            onPick={(j) => j !== "area" && setAdding(j)}
          />
        </div>
      )}
    </div>
  );

  return (
    <div className="h-full">
      {wide ? (
        <div className="h-full flex">
          <div className="w-[360px] lg:w-[420px] shrink-0 border-r border-slate-200 overflow-y-auto bg-slate-50">{listPane}</div>
          <div className="flex-1 min-w-0 overflow-y-auto bg-white">
            {selected ? (
              <div className="max-w-2xl mx-auto p-5 space-y-3">
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <h2 className="text-2xl font-bold text-slate-900">{selected.code}</h2>
                  </div>
                  <button type="button" className={btn.icon} onClick={() => select(null)} aria-label={t("close")}>
                    <X size={22} />
                  </button>
                </div>
                <PointDetailBody point={selected} onEdit={() => setEditing(selected)} onShowOnMap={() => showOnMap(selected)} onDeleted={() => select(null)} />
              </div>
            ) : (
              <EmptyState icon={<MapPin size={24} />} title={t("selectPoint")} />
            )}
          </div>
        </div>
      ) : (
        <>
          {listPane}
          <Sheet open={Boolean(selected)} onClose={() => select(null)} title={selected?.code ?? ""}>
            {selected && (
              <PointDetailBody point={selected} onEdit={() => setEditing(selected)} onShowOnMap={() => showOnMap(selected)} onDeleted={() => select(null)} />
            )}
          </Sheet>
        </>
      )}

      <Sheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={t("filtersTitle")}
        footer={
          <div className="flex gap-2">
            <button type="button" className={cx(btn.secondary, "flex-1")} onClick={() => setFilters((f) => ({ ...EMPTY_FILTERS, q: f.q, sort: f.sort }))}>
              {t("clearFilters")}
            </button>
            <button type="button" className={cx(btn.primary, "flex-1")} onClick={() => setFiltersOpen(false)}>
              {t(reportsOnly || kind === "report" ? "itemsCount" : "pointsCount", { n: list.length })}
            </button>
          </div>
        }
      >
        {filterControls}
      </Sheet>

      {adding === "survey" && <PointForm open onClose={() => setAdding(null)} onSaved={(p) => p && select(p.id)} />}
      {adding === "report" && (
        <ReportForm
          open
          onClose={() => setAdding(null)}
          onSaved={() => {
            if (ownLists) setView("mine");
          }}
        />
      )}
      {editing && <PointForm open point={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PointCard({ point, selected, onOpen, queuedPhotos }: { point: Point; selected: boolean; onOpen: () => void; queuedPhotos: number }) {
  const { t, lang } = useT();
  const thumbs = (point.photos ?? []).filter((p) => p.view_url || p.thumb_url).slice(0, 3);
  const fallbackThumb = thumbs.length ? null : thumbOf(point);
  // A drawn area: its km range and its size ("วาดพื้นที่").
  const shape = isShape(point);
  const chain = shape ? areaKmText(point, lang) : pointChainage(point, lang);
  const n = photoCount(point);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={selected ? "true" : undefined}
      className={cx(
        "w-full text-left rounded-2xl border bg-white p-3 flex gap-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
        selected ? "border-emerald-500 ring-1 ring-emerald-500" : "border-slate-200 hover:border-slate-300",
        // A report card has an orange left edge (survey cards keep the plain one).
        isReport(point) && "border-l-[6px] border-l-orange-600",
      )}
      data-kind={isReport(point) ? "report" : "survey"}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-lg font-bold text-slate-900 leading-none">{point.code}</span>
          <TypeBadge type={point.point_type} />
          <ReviewChip status={reviewStatusOf(point)} />
          <UrgentMark point={point} />
        </div>
        {isReport(point) && <div className="text-sm font-medium text-orange-950 break-words">{reportSummary(point, lang)}</div>}
        {chain && <div className="text-sm font-semibold text-slate-800 tabular-nums">{chain}</div>}
        {shape && (
          <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-sky-900 tabular-nums" data-testid="card-area">
            {point.geometry_type === "polygon" ? <Pentagon size={15} className="text-sky-700 shrink-0" aria-hidden /> : <Spline size={15} className="text-sky-700 shrink-0" aria-hidden />}
            {point.geometry_type === "polygon" ? fmtArea(point.area_m2 ?? 0, lang) : fmtLength(point.length_m ?? 0, lang)}
          </div>
        )}
        {point.title && <div className="text-sm text-slate-700 line-clamp-2 break-words">{point.title}</div>}
        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-xs text-slate-600">
          <SegmentBadge segmentKey={point.segment_key} />
          <span>
            {fmtDate(point.observed_at, lang, false)} {fmtTime(point.observed_at, lang)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Camera size={13} aria-hidden /> {n}
          </span>
          {queuedPhotos > 0 ? (
            <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
              <CloudUpload size={13} aria-hidden /> {t("queuePhotosLeft", { n: queuedPhotos })}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <CloudCheck size={13} aria-hidden /> {t("synced")}
            </span>
          )}
        </div>
      </div>
      <div className="flex gap-1 shrink-0 self-center">
        {thumbs.length > 0 ? (
          thumbs.slice(0, 2).map((ph, i) => (
            <img
              key={ph.id}
              src={ph.thumb_url ?? ph.view_url ?? ""}
              alt=""
              loading="lazy"
              className={cx("w-16 h-16 rounded-xl object-cover bg-slate-100", i === 1 && "hidden sm:block")}
            />
          ))
        ) : fallbackThumb ? (
          <img src={fallbackThumb} alt="" loading="lazy" className="w-16 h-16 rounded-xl object-cover bg-slate-100" />
        ) : (
          <div className="w-16 h-16 rounded-xl bg-slate-100 flex items-center justify-center" aria-hidden>
            <ImageOff size={18} className="text-slate-400" />
          </div>
        )}
      </div>
    </button>
  );
}
