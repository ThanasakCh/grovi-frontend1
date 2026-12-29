import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, Footprints, Languages, Maximize, Menu, Minimize, Rotate3d } from "lucide-react";
import { useLanguage } from "../../contexts/LanguageContext";
import { docTitle, useDocumentTitle } from "../../hooks/useDocumentTitle";
import DesktopMenuSidebar from "../layout/desktop/NavigationSidebar";
import MobileSidebar from "../layout/mobile/NavigationSidebar";
import { INTERPRETATION_PATH, type NavPage } from "../layout/navPages";
import { chip, EdgeButton } from "./controls";
import FreeTab from "./FreeTab";
import { OLD_PLACE, PICTURE, PLACES as SHIPPED, TOUR } from "./stretches";
import { S, type T } from "./strings";
import TourTab from "./TourTab";

// "เดินชมแบบ 3 มิติ": a design concept of the canal, as 360° pictures and as a free walk (Gaussian splat).
// three.js, Spark and the scene files are fetched only when a tab opens. What is shown: stretches.ts.

export function hasWebGL2(): boolean {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

function useMedia(q: string) {
  const [on, setOn] = useState(() => Boolean(window.matchMedia?.(q).matches));
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const f = () => setOn(m.matches);
    m.addEventListener?.("change", f);
    return () => m.removeEventListener?.("change", f);
  }, [q]);
  return on;
}

function useFullScreen() {
  const root = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const f = () => setOn(document.fullscreenElement === root.current && Boolean(root.current));
    document.addEventListener("fullscreenchange", f);
    return () => document.removeEventListener("fullscreenchange", f);
  }, []);
  const toggle = () => void (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())?.catch(() => undefined);
  return { root, on, toggle, can: Boolean(document.fullscreenEnabled) };
}

const PLACES = import.meta.env.DEV ? [...SHIPPED, OLD_PLACE] : SHIPPED;
const TABS = [["tour", "tabTour", Rotate3d], ["free", "tabFree", Footprints]] as const;
type Tab = (typeof TABS)[number][0];
const shellBtn = "inline-flex items-center justify-center rounded-xl text-[#a7b4d0] hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

export default function WalkPage() {
  useDocumentTitle(docTitle("3D walk"));
  const { language, toggleLanguage } = useLanguage();
  const t = useCallback<T>((k, v = {}) => S[k][language === "EN" ? 1 : 0].replace(/\{(\w+)\}/g, (_, n: string) => String(v[n] ?? "")), [language]);
  const navigate = useNavigate();
  const desktop = useMedia("(min-width: 1024px)");
  const coarse = useMedia("(any-pointer: coarse)");
  const [finger, setFinger] = useState(() => navigator.maxTouchPoints > 0 && coarse);
  const touch = coarse || finger; // some browsers report no touch screen until it is used
  const screen = useFullScreen();
  const [menuOpen, setMenuOpen] = useState(false);
  const [gl] = useState(hasWebGL2);
  const [tab, setTab] = useState<Tab>("tour");
  const [placeId, setPlaceId] = useState(PLACES[0].id);
  const place = PLACES.find((p) => p.id === placeId) ?? PLACES[0];
  const lang = language === "EN" ? 1 : 0;
  const where = (tab === "free" ? place : TOUR).name[lang];

  const goTo = (page: NavPage) => {
    if (page === "walk") return;
    if (page === "projects") navigate("/Grovi-cropmonitoring/projects");
    else if (page === "survey") navigate("/Grovi-cropmonitoring/survey");
    else if (page === "interpretation") navigate(INTERPRETATION_PATH);
    else navigate("/Grovi-cropmonitoring", { state: { page } });
  };
  const tabKeys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: Tab = tab === "tour" ? "free" : "tour";
    setTab(next);
    document.getElementById(`walk-tab-${next}`)?.focus();
  };
  const Sidebar = desktop ? DesktopMenuSidebar : MobileSidebar;
  const label = `${where}. ${t("concept")}`;
  const chooser = PLACES.length > 1 && (
    <label className={`pointer-events-auto relative inline-flex items-center rounded-xl max-w-[calc(100vw-5.5rem)] ${chip} focus-within:ring-2 focus-within:ring-white`}>
      <span className="sr-only">{t("choose")}</span>
      <select
        value={place.id}
        onChange={(e) => {
          setPlaceId(e.target.value);
          e.target.blur(); // the keys belong to the walk
        }}
        data-testid="walk-place"
        className="appearance-none bg-transparent min-h-12 pl-4 pr-11 text-[16px] font-semibold leading-normal truncate max-w-full cursor-pointer focus:outline-none"
      >
        {PLACES.map((p) => <option key={p.id} value={p.id} className="text-[#142030] bg-white">{p.name[lang]}</option>)}
      </select>
      <ChevronDown size={19} className="pointer-events-none absolute right-3.5" aria-hidden />
    </label>
  );
  const full = screen.can && <EdgeButton label={t(screen.on ? "exitFull" : "full")} icon={screen.on ? <Minimize size={21} aria-hidden /> : <Maximize size={21} aria-hidden />} onClick={screen.toggle} testid="walk-full" />;

  return (
    <div ref={screen.root} onPointerDownCapture={(e) => e.pointerType === "touch" && setFinger(true)} className="fixed inset-0 flex flex-col text-[#142030] bg-[#0b1326]" style={{ fontFamily: '"Prompt", sans-serif', WebkitTapHighlightColor: "transparent" }}>
      <div role="banner" className={`shrink-0 bg-[#0b1326] text-[#e3e9f8] pt-[env(safe-area-inset-top)] ${screen.on ? "hidden" : ""}`}>
        <div className="flex flex-wrap items-center gap-x-2 px-3 sm:px-4 md:h-16">
          <button type="button" onClick={() => setMenuOpen(true)} className={`${shellBtn} shrink-0 w-11 h-11 -ml-1 my-1.5`} aria-label={t("menu")} title={t("menu")} data-testid="open-menu">
            <Menu size={22} aria-hidden />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-[17px] font-bold leading-snug truncate">{t("title")}</h1>
            <p className="text-[12px] sm:text-[13px] leading-snug text-[#a7b4d0] truncate">{where}</p>
          </div>
          {gl && (
            <div role="tablist" aria-label={t("tabs")} onKeyDown={tabKeys} className="order-last md:order-none w-full md:w-auto mb-2 md:mb-0 md:mx-3 grid grid-cols-2 gap-1 rounded-xl bg-white/10 p-1">
              {TABS.map(([id, name, Icon]) => (
                <button
                  key={id}
                  id={`walk-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  aria-controls="walk-panel"
                  tabIndex={tab === id ? 0 : -1}
                  onClick={(e) => {
                    setTab(id);
                    if (e.detail) e.currentTarget.blur(); // after a mouse click the arrow keys walk, too
                  }}
                  className={`inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-lg text-[15px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${tab === id ? "bg-white text-[#0b1326]" : "text-[#cdd6ea] hover:text-white hover:bg-white/10"}`}
                >
                  <Icon size={18} aria-hidden /> {t(name)}
                </button>
              ))}
            </div>
          )}
          <button type="button" onClick={toggleLanguage} className={`${shellBtn} shrink-0 gap-1.5 min-w-11 min-h-11 px-2.5 text-[14px] font-semibold`} aria-label={t("lang")}>
            <Languages size={18} aria-hidden /> <span className="hidden sm:inline">{t("lang")}</span>
          </button>
        </div>
      </div>

      <div id="walk-panel" {...(gl ? { role: "tabpanel", "aria-labelledby": `walk-tab-${tab}` } : {})} className="relative flex-1 min-h-0 overflow-hidden bg-[#cfe3ee]">
        {!gl ? (
          <>
            <div className="absolute inset-0 overflow-x-auto overflow-y-hidden" tabIndex={0} aria-label={t("hintFlat")}>
              <img src={PICTURE} alt={label} width={5120} height={2560} className="h-full w-auto max-w-none" />
            </div>
            <div className="pointer-events-none absolute inset-x-3 bottom-0 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-2 text-center">
              <p className="rounded-lg bg-white px-3 py-2 text-[14px] leading-normal border border-[#dde2e8]" role="status">{t("noGl")}</p>
              <p className={`rounded-lg px-3 py-1.5 text-[13px] leading-normal ${chip}`}>{t("hintFlat")}</p>
            </div>
          </>
        ) : tab === "tour" ? (
          <>
            <TourTab t={t} paused={menuOpen} label={label} />
            <div className="absolute right-3 top-3">{full}</div>
          </>
        ) : (
          <FreeTab key={place.id} t={t} place={place} chooser={chooser} paused={menuOpen} label={label} touch={touch} onTour={() => setTab("tour")} rail={full} />
        )}
        <p className={`pointer-events-none absolute left-3 top-3 max-w-[calc(100%-5.5rem)] rounded-lg px-3 py-1.5 text-[13px] sm:text-[14px] font-medium leading-normal ${chip}`}>{t("concept")}</p>
      </div>
      <Sidebar isOpen={menuOpen} onClose={() => setMenuOpen(false)} activeItem="walk" onNavigate={goTo} />
    </div>
  );
}
