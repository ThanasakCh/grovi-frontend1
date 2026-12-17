import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Languages } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { isSystemAdmin } from "../auth/SystemAdminRoute";
import { docTitle, useDocumentTitle } from "../../hooks/useDocumentTitle";
import { InterpProvider, useInterp } from "./context";
import { useIT, type IKey } from "./strings";
import WorkTab from "./WorkTab";
import AreaTab from "./AreaTab";
import PracticeTab from "./PracticeTab";
import AccuracyTab from "./AccuracyTab";
import GuideTab from "./GuideTab";
import { btn, cx, Dialog } from "./ui";
import "./interpretation.css";

// Crop-interpretation workbench (CONFIDENTIAL; system admins only; the server enforces it on every call).
// Its own full-screen window, opened in a new tab from the admin menu.

type Tab = "work" | "area" | "practice" | "accuracy" | "guide";
const TABS: { id: Tab; key: IKey }[] = [
  { id: "work", key: "tabWork" },
  { id: "area", key: "tabArea" },
  { id: "practice", key: "tabPractice" },
  { id: "accuracy", key: "tabAccuracy" },
  { id: "guide", key: "tabGuide" },
];

function EngineStatusPill() {
  const { t } = useIT();
  const { status } = useInterp();
  if (!status) return <span className="h-8 w-32 rounded-full bg-white/10" aria-hidden />;
  const on = status.worker_online;
  const label = !status.worker_api_enabled ? t("engineDisabled") : on ? t("engineOn") : t("engineOff");
  const q = status.queue;
  return (
    <span
      className={cx("inline-flex items-center gap-2 rounded-full px-3 min-h-8 text-[13px] font-semibold whitespace-nowrap", on ? "bg-[#103b2d] text-[#b9ecd5]" : "bg-[#3a2a12] text-[#f6d49a]")}
      title={`${label} · ${t("queueLine", { q: q.queued, r: q.running })}`}
      data-testid="engine-status"
      data-online={on}
    >
      <span className={cx("w-2 h-2 rounded-full", on ? "bg-[#4ade80]" : "bg-[#f59e0b]")} aria-hidden />
      <span>{label}</span>
      {(q.queued > 0 || q.running > 0) && <span className="hidden sm:inline font-normal opacity-85 tabular-nums">{t("queueLine", { q: q.queued, r: q.running })}</span>}
    </span>
  );
}

function Shell() {
  const { t, toggleLanguage } = useIT();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((x) => x.id === params.get("tab"))?.id ?? "work") as Tab;
  const guardFn = useRef<(() => boolean) | null>(null);
  const [pendingTab, setPendingTab] = useState<Tab | null>(null);
  const registerGuard = useCallback((g: (() => boolean) | null) => {
    guardFn.current = g;
  }, []);

  const switchTab = (next: Tab, force = false) => {
    if (next === tab) return;
    if (!force && guardFn.current?.()) {
      setPendingTab(next);
      return;
    }
    const p = new URLSearchParams(params);
    p.set("tab", next);
    setParams(p);
  };

  // The admin layout hides the root's scroll; this page manages its own regions too.
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root) return;
    const prev = root.style.overflowY;
    root.style.overflowY = "hidden";
    return () => {
      root.style.overflowY = prev;
    };
  }, []);

  return (
    <div className="h-full flex flex-col">
      <div role="banner" className="shrink-0 bg-[var(--ip-shell)] text-[var(--ip-shell-ink)] pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-2 px-3 sm:px-4 h-14">
          <a href="/admin/dashboard" className="inline-flex items-center justify-center w-10 h-10 -ml-1 rounded-xl text-[var(--ip-shell-muted)] hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" aria-label={t("backToAdmin")} title={t("backToAdmin")}>
            <ArrowLeft size={20} aria-hidden />
          </a>
          <h1 className="text-[17px] font-bold whitespace-nowrap">{t("title")}</h1>
          <nav className="hidden lg:flex items-center gap-1 ml-4 h-full" aria-label={t("title")}>
            {TABS.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => switchTab(x.id)}
                aria-current={tab === x.id ? "page" : undefined}
                className={cx(
                  "relative h-full px-3 text-[15px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white",
                  tab === x.id ? "text-white" : "text-[var(--ip-shell-muted)] hover:text-white",
                )}
                data-testid={`tab-${x.id}`}
              >
                {t(x.key)}
                {tab === x.id && <span className="absolute left-3 right-3 bottom-0 h-[3px] rounded-t bg-[#6ee7b7]" aria-hidden />}
              </button>
            ))}
          </nav>
          <div className="flex-1" />
          <EngineStatusPill />
          <button type="button" onClick={toggleLanguage} className="inline-flex items-center gap-1.5 min-h-10 px-2.5 rounded-xl text-[14px] font-semibold text-[var(--ip-shell-muted)] hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" data-testid="lang-toggle">
            <Languages size={18} aria-hidden /> <span className="hidden sm:inline">{t("langSwitch")}</span>
          </button>
        </div>
        <nav className="lg:hidden flex gap-1 px-2 overflow-x-auto" aria-label={t("title")}>
          {TABS.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => switchTab(x.id)}
              aria-current={tab === x.id ? "page" : undefined}
              className={cx("relative shrink-0 min-h-11 px-3 text-[14px] font-semibold", tab === x.id ? "text-white" : "text-[var(--ip-shell-muted)]")}
              data-testid={`tab-${x.id}`}
            >
              {t(x.key)}
              {tab === x.id && <span className="absolute left-2 right-2 bottom-0 h-[3px] rounded-t bg-[#6ee7b7]" aria-hidden />}
            </button>
          ))}
        </nav>
      </div>
      <div className="flex-1 min-h-0">
        {tab === "work" && <WorkTab registerGuard={registerGuard} />}
        {tab === "area" && <AreaTab />}
        {tab === "practice" && <PracticeTab />}
        {tab === "accuracy" && <AccuracyTab />}
        {tab === "guide" && <GuideTab />}
      </div>
      {pendingTab && (
        <Dialog
          title={t("unsavedTitle")}
          onClose={() => setPendingTab(null)}
          testId="unsaved-tab"
          footer={
            <>
              <button type="button" className={btn.ghost} onClick={() => setPendingTab(null)}>{t("unsavedStay")}</button>
              <button type="button" className={btn.danger} onClick={() => { const n = pendingTab; setPendingTab(null); guardFn.current = null; switchTab(n, true); }}>{t("unsavedDiscard")}</button>
            </>
          }
        >
          <p className="text-[15px]">{t("unsavedBody")}</p>
        </Dialog>
      )}
    </div>
  );
}

export default function InterpretationPage() {
  useDocumentTitle(docTitle("Crop interpretation"));
  const { user } = useAuth();
  // The route is behind AdminProtectedRoute; only a system admin (users.role == "admin") gets the page.
  if (!isSystemAdmin(user)) return <Navigate to="/admin/dashboard" replace />;
  return (
    <div className="ip-root fixed inset-0">
      <InterpProvider>
        <Shell />
      </InterpProvider>
    </div>
  );
}
