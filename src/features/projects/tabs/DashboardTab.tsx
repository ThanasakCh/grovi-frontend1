import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, ClipboardCheck, Download, Droplets, FileText, ImageOff, MapPin, RefreshCw, Route, Share2, Sunset, Users } from "lucide-react";
import * as api from "../projectsApi";
import type { Dashboard, ExportFormat, Point, PointType } from "../types";
import { POINT_TYPE_LABELS, label, useT } from "../strings";
import { POINT_TYPES, POINT_TYPE_STYLE, bangkokDate, fmtDate, fmtKm, fmtTime, pointChainage, pointDay, photoCount, thumbOf } from "../format";
import { useWorkspace } from "../workspace";
import { useAuth } from "../../../contexts/AuthContext";
import { btn, cardCls, cx, EmptyState, ErrorBox, inputCls, Sheet, Spinner, useFeedback } from "../components/ui";
import { AppDatePicker } from "@/components/ui/AppDatePicker";
import { PlaceholderBlocks } from "../components/PageProgress";
import { CoverageBar, DayBars, HBars } from "../components/charts";
import { TypeBadge } from "../points/PointDetail";
import FollowUpCard from "../components/FollowUpCard";
import ActivityCard from "../components/ActivityCard";
import WaterStatusCard from "../components/WaterStatusCard";
import ReferenceCards from "../components/ReferenceCards";
import CanalCards from "../components/CanalCards";
import ProjectDashboardCard from "../components/ProjectDashboardCard";
import ReachSummaryCard from "../components/ReachSummaryCard";
import MemberRoster from "../components/MemberRoster";
import { REVIEW_STATUS_LABELS, ROLE_RANK, pick, pointTypeLabel, useAccess, type DashboardReports } from "../reportTypes";
import { trackPending } from "../pending";

function Kpi({ icon, label: lbl, value, sub, tone }: { icon: React.ReactNode; label: string; value: React.ReactNode; sub?: React.ReactNode; tone: string }) {
  return (
    <div className={cx(cardCls, "p-3 sm:p-4 flex flex-col gap-1 min-w-0")}>
      <div className="flex items-center gap-2 text-sm text-slate-600 min-w-0">
        <span className={cx("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", tone)} aria-hidden>
          {icon}
        </span>
        <span className="truncate">{lbl}</span>
      </div>
      <div className="text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums leading-tight">{value}</div>
      {sub && <div className="text-xs sm:text-sm text-slate-600">{sub}</div>}
    </div>
  );
}

function Card({ title, children, action, className }: { title: string; children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <section className={cx(cardCls, "p-4 space-y-3 min-w-0", className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-800">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** SPEC-B: the Dashboard page is for viewer and up (the tab itself is hidden by the workspace shell). */
export default function DashboardTab() {
  const { t } = useT();
  const access = useAccess();
  if (!access.pages.dashboard) {
    return (
      <div className="max-w-7xl mx-auto p-3 sm:p-5" data-testid="dash-no-access">
        <EmptyState title={t("dashNoAccess")} />
      </div>
    );
  }
  return <DashboardPage />;
}

function DashboardPage() {
  const { t, lang } = useT();
  const access = useAccess();
  const tRef = useRef(t);
  tRef.current = t;
  const { project, noteError, points, layers, access: projectAccess } = useWorkspace();
  // Same rule as the tab bar: a role that sees reports only reads "รายงาน", not "จุดสำรวจ".
  const reportsOnly = projectAccess.can.see_internal_points === false;
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  // SPEC-B matrix rows 5-6 (review R4): exports with can.export, the activity feed for editor and up (not even
  // requested below), the agencies card with pages.agencies; the roster (row 4, review R5) for viewer and up.
  const canExport = access.can.export;
  const showActivity = access.rank >= ROLE_RANK.editor;
  const showAgencies = access.pages.agencies;
  const showMembers = access.rank >= ROLE_RANK.viewer;
  // "Today" in Asia/Bangkok; recomputed after midnight and whenever the app comes back to the front.
  const [today, setToday] = useState(() => bangkokDate());
  const [date, setDate] = useState(today);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);

  useEffect(() => {
    const check = () => {
      const now = bangkokDate();
      setToday((prev) => {
        if (prev === now) return prev;
        // The user was looking at "today": follow the new day.
        setDate((d) => (d === prev ? now : d));
        return now;
      });
    };
    const timer = window.setInterval(check, 60_000);
    const onVis = () => document.visibilityState === "visible" && check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Only the newest request may update the screen (date changes + auto-refresh can overlap on slow links).
  const reqSeq = useRef(0);
  // `track`: the page loading indicator follows this request (first load, a date the user picked, the
  // refresh button); the 60 s auto-refresh and the refresh on returning to the browser tab stay silent.
  const load = useCallback(async (track = false) => {
    const seq = ++reqSeq.current;
    setLoading(true);
    try {
      const request = api.getDashboard(project.id, date);
      const res = await (track ? trackPending("dashboard", request, { label: tRef.current("ldDashSummary") }) : request);
      if (seq !== reqSeq.current) return;
      setData(res);
      setError(null);
      setUpdatedAt(new Date());
    } catch (err) {
      if (seq !== reqSeq.current) return;
      setError(api.errorText(noteError(err), tRef.current));
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, [project.id, date, noteError]);
  useEffect(
    () => () => {
      reqSeq.current += 1; // unmounted: drop in-flight responses
    },
    [],
  );

  useEffect(() => {
    load(true);
  }, [load]);

  // Auto-refresh every 60 s while the page is visible.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 60_000);
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  const doExport = async (format: ExportFormat | "photos", forDay: boolean) => {
    const key = `${format}-${forDay}`;
    const suffix = forDay ? date : "all";
    if (format === "photos") {
      setExporting(key);
      try {
        const n = await api.startPhotosZipDownload(project.id, forDay ? date : undefined);
        if (n) toast(t("zipStarted", { n }));
        else toast(t("zipNoPhotos"), "error");
      } catch (err) {
        toast(noteError(err).message, "error");
      } finally {
        setExporting(null);
      }
      return;
    }
    setExporting(key);
    try {
      await api.downloadExport(project.id, format, {
        date: forDay ? date : undefined,
        fallbackName: `${project.code || "project"}_${suffix}.${format}`,
      });
    } catch (err) {
      toast(noteError(err).message, "error");
    } finally {
      setExporting(null);
    }
  };

  const segments = project.settings.segments ?? [];
  const cov = data?.coverage;
  const covLen = cov?.centerline_length_m ?? null;
  const dayLabel = date === today ? t("today") : fmtDate(date, lang);
  /** [name, points] of everyone who recorded points on the selected day, busiest first. */
  const surveyors = useMemo(() => {
    // The points list carries only the creator's id: name them from the project roster (or "you").
    const names = new Map((project.members ?? []).map((m) => [m.user_id, m.name || m.email.split("@")[0]]));
    const counts = new Map<string, number>();
    for (const p of points ?? []) {
      if (pointDay(p) !== date) continue;
      const id = p.created_by ?? "";
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => [id && id === user?.id ? t("you") : (p0(id) ?? t("unknownUser")), n] as const);
    function p0(id: string) {
      return id ? names.get(id) : undefined;
    }
  }, [points, date, t, project.members, user?.id]);

  // The "จุดสำรวจ" tile counts survey points only (the points switch says the same); the dashboard totals
  // include problem reports, so they come off here: all of them from by_type, the day's from the points list.
  const reportTotal = data?.by_type.report ?? 0;
  const reportsOnDay = (points ?? []).filter((p) => p.point_type === "report" && pointDay(p) === date).length;
  const surveyTotal = data ? Math.max(0, data.totals.points - reportTotal) : 0;
  const surveyDay = data ? Math.max(0, data.totals.points_today - reportsOnDay) : 0;

  // Grey placeholders where the cards will be; the page's status row above says what is loading.
  if (!data && !error) return <PlaceholderBlocks variant="dashboard" className="max-w-7xl mx-auto p-3 sm:p-4" />;

  return (
    <div className="max-w-7xl mx-auto p-3 sm:p-5 space-y-4 pb-8">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="pw-dash-date">
          {t("date")}
        </label>
        <AppDatePicker id="pw-dash-date" className="w-auto min-w-[11rem]" value={date} max={today} clearable={false} onChange={(v) => setDate(v || today)} data-testid="dash-date" />
        {date !== today && (
          <button type="button" className={btn.secondary} onClick={() => setDate(today)}>
            {t("today")}
          </button>
        )}
        <button type="button" className={btn.iconBordered} onClick={() => load(true)} aria-label={t("retry")} title={t("autoRefresh")}>
          <RefreshCw size={18} className={loading ? "animate-spin" : ""} />
        </button>
        <span className="text-xs text-slate-500 hidden sm:inline" aria-live="polite">
          {updatedAt && t("lastUpdated", { t: fmtTime(updatedAt, lang) })}
        </span>
        <button type="button" className={cx(btn.primary, "ml-auto")} onClick={() => setSummaryOpen(true)} disabled={!data}>
          <Sunset size={18} /> {t("eveningSummary")}
        </button>
      </div>

      {error && <ErrorBox message={error} onRetry={() => load(true)} />}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi
              icon={<MapPin size={18} />}
              tone="bg-emerald-100 text-emerald-700"
              label={t("kpiPoints")}
              value={<span data-testid="kpi-points">{surveyTotal}</span>}
              sub={
                <>
                  <span className="font-semibold text-emerald-700">{date === today ? t("kpiToday", { n: surveyDay }) : `${dayLabel}: ${surveyDay}`}</span>
                  {reportTotal > 0 && <span className="block text-orange-700" data-testid="kpi-points-reports">{t("kpiPlusReports", { n: reportTotal })}</span>}
                </>
              }
            />
            <Kpi
              icon={<Droplets size={18} />}
              tone="bg-orange-100 text-orange-700"
              label={t("kpiOutfalls")}
              value={data.totals.outfalls}
              sub={t("kpiFlowing", { n: data.totals.outfalls_flowing })}
            />
            <Kpi
              icon={<Camera size={18} />}
              tone="bg-sky-100 text-sky-700"
              label={t("kpiPhotos")}
              value={data.totals.photos}
              sub={date === today ? t("kpiToday", { n: data.totals.photos_today }) : `${dayLabel}: ${data.totals.photos_today}`}
            />
            {covLen ? (
              <Kpi
                icon={<Route size={18} />}
                tone="bg-violet-100 text-violet-700"
                label={t("kpiCoverage")}
                value={`${Math.round(cov?.covered_pct ?? 0)}%`}
                sub={t("kpiCoverageKm", { a: fmtKm(cov?.covered_m, 1), b: fmtKm(covLen, 1) })}
              />
            ) : (
              // No centerline: coverage cannot be computed; show who surveyed on the selected day instead.
              <Kpi
                icon={<Users size={18} />}
                tone="bg-violet-100 text-violet-700"
                label={t("kpiSurveyors")}
                // The points list loads separately: until it is here the count is unknown, not 0.
                value={points === null ? <span className="inline-flex items-center" data-testid="kpi-surveyors-loading"><Spinner size={22} className="text-slate-400" /><span className="sr-only">{t("loading")}</span></span> : surveyors.length}
                sub={points === null ? t("loading") : surveyors.length ? t("kpiTopSurveyor", { name: surveyors[0][0], n: surveyors[0][1] }) : t("kpiNoSurveyors")}
              />
            )}
          </div>

          {covLen ? (
            <Card title={t("chainageCoverage")}>
              <>
                <CoverageBar
                  lengthM={covLen}
                  segments={segments}
                  intervals={cov?.intervals ?? []}
                  kmLabel={t("km")}
                  ariaLabel={`${t("chainageCoverage")}: ${Math.round(cov?.covered_pct ?? 0)}%`}
                />
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
                  {segments.map((s) => (
                    <span key={s.key} className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: s.color }} aria-hidden />
                      {s.name} ({fmtKm(s.start_m, 2)}–{fmtKm(s.end_m, 2)})
                    </span>
                  ))}
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-sm bg-emerald-600" aria-hidden />
                    {t("coveredLegend")}
                  </span>
                  <span className="text-slate-500">{t("km")}</span>
                </div>
              </>
            </Card>
          ) : (
            <Card title={t("followUp")}>
              <FollowUpCard points={points ?? []} onOpenPoint={(p) => navigate(`/Grovi-cropmonitoring/projects/${project.id}/points?point=${p.id}`)} />
            </Card>
          )}

          {(data as Dashboard & DashboardReports).reports && (() => {
            // SPEC-B section 6: review counts the role may see (pending/rejected are the caller's own below editor).
            const r = (data as Dashboard & DashboardReports).reports!;
            const cell = (label: string, n: number, tone: string, testId: string) => (
              <div className={cx("rounded-xl border p-3 min-w-0", tone)} data-testid={testId} data-n={n}>
                <div className="text-xs font-semibold truncate">{label}</div>
                <div className="text-2xl font-bold tabular-nums">{n}</div>
              </div>
            );
            return (
              <Card
                title={t("dashReports")}
                action={
                  <button type="button" className={btn.small + " min-h-11"} onClick={() => navigate(`/Grovi-cropmonitoring/projects/${project.id}/points`)}>
                    {t(reportsOnly ? "tab_reports" : "tab_points")}
                  </button>
                }
              >
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="dash-review-counts">
                  {/* A role that cannot see other people's pending/rejected reports (viewer) would read zeros there
                      as "nothing waiting": it gets the approved count only (round 4, F9). */}
                  {access.can.see_others_pending && cell(pick(REVIEW_STATUS_LABELS.pending, lang), r.pending, "border-amber-300 bg-amber-50 text-amber-950", "dash-reports-pending")}
                  {cell(pick(REVIEW_STATUS_LABELS.approved, lang), r.approved, "border-emerald-300 bg-emerald-50 text-emerald-950", "dash-reports-approved")}
                  {access.can.see_others_pending && cell(pick(REVIEW_STATUS_LABELS.rejected, lang), r.rejected, "border-slate-300 bg-slate-50 text-slate-800", "dash-reports-rejected")}
                  {access.can.see_others_pending && access.rank >= ROLE_RANK.editor && cell(t("dashUrgentPending"), r.urgent_pending ?? 0, "border-red-300 bg-red-50 text-red-900", "dash-reports-urgent")}
                </div>
              </Card>
            );
          })()}

          <Card title={t("waterStatus")}>
            <WaterStatusCard points={points ?? []} layers={layers ?? []} refreshKey={updatedAt?.getTime()} inputsReady={points !== null && layers !== null} />
          </Card>

          {showActivity && (
            <Card title={t("recentActivity")}>
              <ActivityCard
                projectId={project.id}
                refreshKey={updatedAt?.getTime()}
                onOpenPoint={(id) => navigate(`/Grovi-cropmonitoring/projects/${project.id}/points?point=${id}`)}
              />
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card title={t("pointsByDay")} className={canExport ? "lg:col-span-2" : "lg:col-span-3"}>
              {data.by_day.length ? (
                <DayBars data={data.by_day} lang={lang} selected={date} onSelect={setDate} ariaLabel={t("pointsByDay")} />
              ) : (
                <p className="text-sm text-slate-500 py-6 text-center">{t("noData")}</p>
              )}
            </Card>
            {canExport && <Card title={t("quickExport")}>
              <p className="text-xs text-slate-500">{t("exportFor", { d: dayLabel })}</p>
              <div className="grid grid-cols-2 gap-2">
                {(["kml", "csv", "geojson", "photos"] as const).map((f) => (
                  <button key={f} type="button" className={btn.secondary} onClick={() => doExport(f, true)} disabled={Boolean(exporting)}>
                    {exporting === `${f}-true` ? <Spinner size={16} /> : <Download size={16} />}
                    {f === "photos" ? t("photosZip") : f.toUpperCase()}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-500 pt-1">{t("exportAll")}</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-2">
                {(["kml", "csv", "geojson", "photos"] as const).map((f) => (
                  <button key={f} type="button" className={btn.small + " min-h-11"} onClick={() => doExport(f, false)} disabled={Boolean(exporting)} data-testid={`export-all-${f}`}>
                    {exporting === `${f}-false` ? <Spinner size={14} /> : null}
                    {f === "photos" ? t("photosZip") : f.toUpperCase()}
                  </button>
                ))}
              </div>
            </Card>}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card title={t("byType")}>
              {Object.values(data.by_type).some(Boolean) ? (
                <HBars
                  rows={[...POINT_TYPES, "report" as const].filter((k) => (data.by_type as Record<string, number | undefined>)[k]).map((k) => ({
                    key: k, label: pointTypeLabel(k, lang), value: (data.by_type as Record<string, number | undefined>)[k] ?? 0, color: POINT_TYPE_STYLE[k].color,
                  }))}
                />
              ) : (
                <p className="text-sm text-slate-500">{t("noData")}</p>
              )}
            </Card>
            <Card title={t("bySegment")}>
              {data.by_segment.length ? (
                <HBars
                  rows={data.by_segment.map((s) => ({
                    key: s.key, label: s.name, value: s.count, color: s.color,
                    sub: s.outfalls ? `· ${label(POINT_TYPE_LABELS, "outfall", lang)} ${s.outfalls}` : undefined,
                  }))}
                />
              ) : (
                <p className="text-sm text-slate-500">{t("noData")}</p>
              )}
            </Card>
          </div>

          <ReferenceCards project={project} layers={layers ?? []} bySegment={data.by_segment} />
          {/* SPEC-B 8: CanalCards' reported-problems card reads tables shipped inside the frontend bundle, which
              the server cannot hide: viewer and up only. */}
          {access.rank >= ROLE_RANK.viewer && <CanalCards project={project} layers={layers ?? []} points={points} />}
          <ProjectDashboardCard project={project} layers={layers ?? []} />
          <ReachSummaryCard project={project} layers={layers ?? []} dashboard={data as Dashboard & DashboardReports} />

          {showAgencies && <Card
            title={t("agencyProgress")}
            action={
              <button type="button" className={btn.small} onClick={() => navigate(`/Grovi-cropmonitoring/projects/${project.id}/agencies`)}>
                {t("tab_agencies")}
              </button>
            }
          >
            {data.agencies.length ? (
              <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {data.agencies.map((a) => (
                  <li key={a.id} className="rounded-xl border border-slate-200 p-3 space-y-2">
                    <div>
                      <div className="font-semibold text-slate-900 break-words leading-snug">{a.short_name || a.name}</div>
                      {a.visit_label && <div className="text-xs text-slate-500">{a.visit_label}</div>}
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div className="flex items-center gap-1.5">
                        <ClipboardCheck size={15} className="text-sky-600" aria-hidden />
                        <span className="text-slate-600">{t("answers")}</span>
                        <b className={cx("tabular-nums", a.answered >= 3 ? "text-emerald-700" : "text-slate-900")}>{a.answered}/3</b>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <FileText size={15} className="text-amber-600" aria-hidden />
                        <span className="text-slate-600">{t("docsShort")}</span>
                        <b className="tabular-nums">
                          {a.docs_received}/{a.docs_total}
                        </b>
                      </div>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
                      <div className="h-full bg-amber-500" style={{ width: `${a.docs_total ? (a.docs_received / a.docs_total) * 100 : 0}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">{t("noAgencies")}</p>
            )}
          </Card>}

          {showMembers && (
            <Card title={t("projectMembers")}>
              <MemberRoster project={project} testId="dash-members" />
            </Card>
          )}

          <Card
            title={t("recentPoints")}
            action={
              <button type="button" className={btn.small} onClick={() => navigate(`/Grovi-cropmonitoring/projects/${project.id}/points`)}>
                {t(reportsOnly ? "tab_reports" : "tab_points")}
              </button>
            }
          >
            {data.recent.length ? (
              <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                {data.recent.map((p) => (
                  <li key={p.id}>
                    <RecentPoint point={p} onOpen={() => navigate(`/Grovi-cropmonitoring/projects/${project.id}/points?point=${p.id}`)} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">{t("noData")}</p>
            )}
          </Card>
        </>
      )}

      {data && (
        <EveningSummary
          open={summaryOpen}
          onClose={() => setSummaryOpen(false)}
          date={date}
          data={data}
          points={points ?? []}
          onExport={doExport}
          exporting={exporting}
          canExport={canExport}
        />
      )}
    </div>
  );
}

function RecentPoint({ point, onOpen }: { point: Point; onOpen: () => void }) {
  const { lang } = useT();
  const thumb = thumbOf(point);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 rounded-xl border border-slate-200 p-2 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
    >
      <div className="w-14 h-14 rounded-lg bg-slate-100 overflow-hidden shrink-0 flex items-center justify-center">
        {thumb ? <img src={thumb} alt="" loading="lazy" className="w-full h-full object-cover" /> : <ImageOff size={18} className="text-slate-400" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-bold text-slate-900">{point.code}</span>
          <TypeBadge type={point.point_type} />
        </div>
        <div className="text-xs text-slate-600 truncate">
          {[pointChainage(point, lang), fmtTime(point.observed_at, lang), point.title].filter(Boolean).join(" · ")}
        </div>
      </div>
    </button>
  );
}

function EveningSummary({
  open, onClose, date, data, points, onExport, exporting, canExport,
}: {
  open: boolean;
  onClose: () => void;
  date: string;
  data: Dashboard;
  points: Point[];
  onExport: (f: ExportFormat | "photos", forDay: boolean) => void;
  exporting: string | null;
  canExport: boolean;
}) {
  const { t, lang } = useT();
  const { project } = useWorkspace();
  const { toast } = useFeedback();
  const dayPoints = useMemo(
    () => points.filter((p) => pointDay(p) === date)
      .sort((a, b) => (a.chainage_m ?? Infinity) - (b.chainage_m ?? Infinity)),
    [points, date],
  );
  const text = useMemo(() => {
    const byType = new Map<PointType, Point[]>();
    dayPoints.forEach((p) => byType.set(p.point_type, [...(byType.get(p.point_type) ?? []), p]));
    const chains = dayPoints.filter((p) => p.chainage_m !== null).map((p) => p.chainage_m as number);
    const lines = [
      `${project.name} — ${t("eveningTitle", { d: fmtDate(date, lang) })}`,
      `${t("kpiPoints")}: ${dayPoints.length} · ${t("kpiPhotos")}: ${dayPoints.reduce((n, p) => n + photoCount(p), 0)}`,
      ...[...byType.entries()].map(([k, list]) => `- ${pointTypeLabel(k, lang)} ${list.length}: ${list.map((p) => p.code).join(", ")}`),
    ];
    const flowing = dayPoints.filter((p) => p.point_type === "outfall" && p.attributes?.outfall_flowing).length;
    if (byType.get("outfall")?.length) lines.push(`- ${t("kpiFlowing", { n: flowing })}`);
    if (chains.length) {
      const fmt = (m: number) => pointChainage({ chainage_m: m } as Point, lang);
      lines.push(`${t("chainage")}: ${fmt(Math.min(...chains))} – ${fmt(Math.max(...chains))}`);
    }
    if (data.coverage.centerline_length_m) {
      lines.push(`${t("kpiCoverage")}: ${Math.round(data.coverage.covered_pct)}% (${fmtKm(data.coverage.covered_m, 1)}/${fmtKm(data.coverage.centerline_length_m, 1)} ${t("km")})`);
    }
    const noPhoto = dayPoints.filter((p) => photoCount(p) === 0).map((p) => p.code);
    if (noPhoto.length) lines.push(`${t("noPhoto")}: ${noPhoto.join(", ")}`);
    return lines.join("\n");
  }, [dayPoints, data, date, lang, project.name, t]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast(t("copied"));
    } catch {
      toast(t("saveFailed"), "error");
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: project.name, text });
    } catch {
      /* cancelled */
    }
  };

  return (
    <Sheet open={open} onClose={onClose} wide title={t("eveningTitle", { d: fmtDate(date, lang) })}>
      <div className="space-y-5">
        {canExport && <ol className="space-y-2 text-sm text-slate-700 list-decimal pl-5">
          <li>{t("eveningStep1")}</li>
          <li>{t("eveningStep2")}</li>
          <li>{t("eveningStep3")}</li>
        </ol>}
        {canExport && <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn.primary} onClick={() => onExport("kml", true)} disabled={Boolean(exporting)}>
            {exporting === "kml-true" ? <Spinner size={16} /> : <Download size={16} />} KML
          </button>
          <button type="button" className={btn.primary} onClick={() => onExport("photos", true)} disabled={Boolean(exporting)}>
            {exporting === "photos-true" ? <Spinner size={16} /> : <Download size={16} />} {t("photosZip")}
          </button>
          <button type="button" className={btn.secondary} onClick={() => onExport("csv", true)} disabled={Boolean(exporting)}>
            <Download size={16} /> CSV
          </button>
          <button type="button" className={btn.secondary} onClick={() => onExport("geojson", true)} disabled={Boolean(exporting)}>
            <Download size={16} /> GeoJSON
          </button>
        </div>}
        <div className="space-y-2">
          <pre className="whitespace-pre-wrap break-words rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm font-sans text-slate-800">{text}</pre>
          <div className="flex gap-2">
            <button type="button" className={btn.secondary} onClick={copy}>
              {t("summaryCopy")}
            </button>
            {typeof navigator.share === "function" && (
              <button type="button" className={btn.secondary} onClick={share}>
                <Share2 size={16} /> {t("share")}
              </button>
            )}
          </div>
        </div>
        {dayPoints.length === 0 ? (
          <EmptyState title={t("noPointsDay")} />
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {dayPoints.map((p) => {
              const incomplete = photoCount(p) === 0;
              return (
                <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <b className="w-14 shrink-0">{p.code}</b>
                  <TypeBadge type={p.point_type} />
                  <span className="text-slate-600 truncate flex-1">{pointChainage(p, lang)}</span>
                  {incomplete && <span className="text-xs font-semibold text-amber-800 bg-amber-100 rounded-full px-2 py-0.5">{t("noPhoto")}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
