import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Armchair, Languages, Menu, RotateCcw, Rotate3d, Footprints } from "lucide-react";
import { useLanguage } from "../../contexts/LanguageContext";
import { docTitle, useDocumentTitle } from "../../hooks/useDocumentTitle";
import DesktopMenuSidebar from "../layout/desktop/NavigationSidebar";
import MobileSidebar from "../layout/mobile/NavigationSidebar";
import { INTERPRETATION_PATH, type NavPage } from "../layout/navPages";
import type { SceneHandle } from "./scene";

// "เดินชมแบบ 3 มิติ": walk through a design concept of the canal (Gaussian splat). three.js, Spark and the scene
// files are fetched only here. Files: public/assets/scenes/<version>/ (static, not bundled, cached for a year:
// a changed scene needs a new folder name).
const BASE = "/assets/scenes/bridge-v1";
const PICTURE = `${BASE}/bridge_360.jpg`;
const SIZE_MB = 18;

const S = {
  title: ["เดินชมแบบ 3 มิติ", "3D walk"],
  place: ["สะพานไม้ กม. 0+174 ถึง 0+200", "Timber bridge, km 0+174 to 0+200"],
  concept: ["ภาพแนวคิด ยังไม่ใช่แบบก่อสร้าง", "Concept picture, not a construction design"],
  menu: ["เปิดเมนู", "Open menu"],
  lang: ["English", "ภาษาไทย"],
  loading: ["กำลังโหลดฉาก", "Loading the scene"],
  loaded: ["{n} จาก {t} MB", "{n} of {t} MB"],
  preparing: ["กำลังเตรียมฉาก…", "Preparing the scene…"],
  hintKeys: ["ลากเพื่อหันมอง กด W A S D หรือลูกศรเพื่อเดิน", "Drag to look around. Press W A S D or the arrow keys to walk."],
  hintTouch: ["ลากจอเพื่อหันมอง ดันปุ่มวงกลมเพื่อเดิน", "Drag the screen to look around. Push the round pad to walk."],
  hintSeated: ["ลากเพื่อหันมองรอบตัว", "Drag to look around"],
  hintPano: ["ภาพนิ่ง 360 องศา ลากเพื่อหันมอง", "Still 360° picture. Drag to look around."],
  hintFlat: ["ภาพนิ่ง 360 องศา เลื่อนซ้ายขวาเพื่อดูรอบตัว", "Still 360° picture. Scroll sideways to see all around."],
  sit: ["นั่งตรงนี้", "Sit here"],
  stand: ["ลุกขึ้น", "Stand up"],
  reset: ["กลับจุดเริ่มต้น", "Back to the start"],
  pad: ["ปุ่มเดิน ดันไปทางที่จะเดิน", "Walking pad: push towards where you want to go"],
  toPano: ["ดูภาพนิ่ง 360 แทน", "Show the still 360° picture"],
  toWalk: ["เดินชมแบบ 3 มิติ", "Walk in 3D"],
  retry: ["ลองอีกครั้ง", "Try again"],
  failed: ["โหลดฉากไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง หรือดูภาพนิ่งแทน", "The scene did not load. Check the connection and try again, or see the still picture."],
  lost: ["เครื่องนี้หยุดแสดงภาพ 3 มิติกลางคัน อาจเพราะหน่วยความจำไม่พอ ปิดแท็บอื่นแล้วลองอีกครั้ง หรือดูภาพนิ่งแทน", "This device stopped drawing 3D, perhaps because memory ran out. Close other tabs and try again, or see the still picture."],
  noGl: ["เบราว์เซอร์นี้เปิดภาพ 3 มิติไม่ได้ (ไม่มี WebGL2) จึงแสดงภาพนิ่งแทน", "This browser cannot show 3D (no WebGL2), so you see a still picture."],
  slow: ["เครื่องนี้แสดงภาพ 3 มิติได้ช้า", "3D is slow on this device."],
  stay: ["เดินต่อ", "Keep walking"],
} as const;
type Key = keyof typeof S;

type Mode = "walk" | "pano" | "flat";
type Phase = "loading" | "ready" | "failed" | "lost";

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

/** On-screen walking pad: distance from the centre is the speed. */
function WalkPad({ label, onMove }: { label: string; onMove: (forward: number, right: number) => void }) {
  const [at, setAt] = useState<[number, number]>([0, 0]);
  const id = useRef<number | null>(null);
  const R = 44;
  const track = (e: ReactPointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    let x = e.clientX - b.left - b.width / 2;
    let y = e.clientY - b.top - b.height / 2;
    const d = Math.hypot(x, y);
    if (d > R) {
      x *= R / d;
      y *= R / d;
    }
    setAt([x, y]);
    onMove(-y / R, x / R);
  };
  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== id.current) return;
    id.current = null;
    setAt([0, 0]);
    onMove(0, 0);
  };
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="walk-pad"
      className="relative w-32 h-32 rounded-full border-2 border-white/80 bg-[#0b1326]/45 select-none"
      style={{ touchAction: "none", WebkitTouchCallout: "none" }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (id.current !== null) return;
        id.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        track(e);
      }}
      onPointerMove={(e) => e.pointerId === id.current && track(e)}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      <span className="absolute left-1/2 top-1/2 w-14 h-14 -ml-7 -mt-7 rounded-full bg-white flex items-center justify-center text-[#0f6b4f]" style={{ transform: `translate(${at[0]}px, ${at[1]}px)` }}>
        <Footprints size={24} aria-hidden />
      </span>
    </div>
  );
}

const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#2563c9]";
const primary = `inline-flex items-center justify-center gap-2 min-h-12 px-5 rounded-xl bg-[#0f6b4f] hover:bg-[#0c5a42] active:bg-[#094634] text-white text-[16px] font-semibold transition-colors duration-150 ${focus}`;
const plain = `inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl bg-white hover:bg-[#eef2f6] active:bg-[#e3e8ee] border border-[#c3cbd5] text-[#142030] text-[15px] font-semibold transition-colors duration-150 ${focus}`;
const shellBtn = "inline-flex items-center justify-center rounded-xl text-[#a7b4d0] hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

export default function WalkPage() {
  useDocumentTitle(docTitle("3D walk"));
  const { language, toggleLanguage } = useLanguage();
  const t = useCallback((k: Key, v: Record<string, string | number> = {}) => S[k][language === "EN" ? 1 : 0].replace(/\{(\w+)\}/g, (_, n: string) => String(v[n] ?? "")), [language]);
  const navigate = useNavigate();
  const desktop = useMedia("(min-width: 1024px)");
  const touch = useMedia("(any-pointer: coarse)");
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<SceneHandle | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [gl] = useState(hasWebGL2);
  const [mode, setMode] = useState<Mode>(gl ? "walk" : "flat");
  const [phase, setPhase] = useState<Phase>("loading");
  const [part, setPart] = useState(0);
  const [seat, setSeat] = useState({ near: false, seated: false });
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const el = host.current;
    if (!el || mode === "flat") return;
    const ac = new AbortController();
    let opened: { dispose: () => void } | null = null;
    setPhase("loading");
    setPart(0);
    setSlow(false);
    setSeat({ near: false, seated: false });
    void (async () => {
      try {
        const lib = await import("./scene");
        ac.signal.throwIfAborted();
        if (mode === "pano") opened = await lib.openPanorama(el, PICTURE, ac.signal);
        else {
          const h = await lib.openWalk(el, BASE, ac.signal, { onProgress: setPart, onSeat: setSeat, onSlow: () => setSlow(true), onLost: () => setPhase("lost") });
          opened = h;
          handle.current = h;
        }
        if (ac.signal.aborted) opened.dispose();
        else setPhase("ready");
      } catch (err) {
        if (ac.signal.aborted) return;
        console.warn("3D walk:", err instanceof Error ? err.message : "failed");
        setPhase("failed");
      }
    })();
    return () => {
      ac.abort();
      handle.current = null;
      opened?.dispose();
    };
  }, [mode, attempt]);

  useEffect(() => {
    handle.current?.setPaused(menuOpen);
  }, [menuOpen, phase]);

  const goTo = (page: NavPage) => {
    if (page === "walk") return;
    if (page === "projects") navigate("/Grovi-cropmonitoring/projects");
    else if (page === "survey") navigate("/Grovi-cropmonitoring/survey");
    else if (page === "interpretation") navigate(INTERPRETATION_PATH);
    else navigate("/Grovi-cropmonitoring", { state: { page } });
  };
  const Sidebar = desktop ? DesktopMenuSidebar : MobileSidebar;
  const walking = mode === "walk" && phase === "ready";
  const hint = mode === "flat" ? t("hintFlat") : mode === "pano" ? t("hintPano") : seat.seated ? t("hintSeated") : touch && !desktop ? t("hintTouch") : t("hintKeys");

  return (
    <div className="fixed inset-0 flex flex-col text-[#142030]" style={{ fontFamily: '"Prompt", sans-serif', WebkitTapHighlightColor: "transparent" }}>
      <div role="banner" className="shrink-0 bg-[#0b1326] text-[#e3e9f8] pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-2 px-3 sm:px-4 h-14">
          <button type="button" onClick={() => setMenuOpen(true)} className={`${shellBtn} shrink-0 w-11 h-11 -ml-1`} aria-label={t("menu")} title={t("menu")} data-testid="open-menu">
            <Menu size={22} aria-hidden />
          </button>
          <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
            <h1 className="text-[17px] font-bold leading-snug truncate">{t("title")}</h1>
            <p className="text-[12px] sm:text-[14px] leading-snug text-[#a7b4d0] truncate">{t("place")}</p>
          </div>
          <button type="button" onClick={toggleLanguage} className={`${shellBtn} shrink-0 gap-1.5 min-w-11 min-h-11 px-2.5 text-[14px] font-semibold`} aria-label={t("lang")}>
            <Languages size={18} aria-hidden /> <span className="hidden sm:inline">{t("lang")}</span>
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden bg-[#cfe3ee]">
        {mode === "flat" ? (
          <div className="absolute inset-0 overflow-x-auto overflow-y-hidden" tabIndex={0} aria-label={t("hintFlat")}>
            <img src={PICTURE} alt={t("place")} width={5120} height={2560} className="h-full w-auto max-w-none" />
          </div>
        ) : (
          <div ref={host} className="absolute inset-0" data-testid="walk-scene" data-phase={phase} role="img" aria-label={`${t("place")}. ${t("concept")}`} />
        )}

        <div className="pointer-events-none absolute left-3 right-3 top-3 flex items-start justify-between gap-3">
          <p className="rounded-lg bg-white px-3 py-1.5 text-[13px] sm:text-[14px] font-semibold leading-normal border border-[#dde2e8]">{t("concept")}</p>
          <div className="pointer-events-auto flex flex-col items-end gap-2">
            {walking && (
              <button type="button" className={plain} onClick={() => handle.current?.reset()} aria-label={t("reset")} title={t("reset")} data-testid="walk-reset">
                <RotateCcw size={18} aria-hidden /> <span className="hidden sm:inline">{t("reset")}</span>
              </button>
            )}
            {gl && (phase === "ready" || mode === "pano") && (
              <button type="button" className={plain} onClick={() => setMode(mode === "walk" ? "pano" : "walk")} aria-label={t(mode === "walk" ? "toPano" : "toWalk")} title={t(mode === "walk" ? "toPano" : "toWalk")} data-testid="walk-mode">
                {mode === "walk" ? <Rotate3d size={18} aria-hidden /> : <Footprints size={18} aria-hidden />} <span className="hidden sm:inline">{t(mode === "walk" ? "toPano" : "toWalk")}</span>
              </button>
            )}
          </div>
        </div>

        {mode !== "flat" && phase === "loading" && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white border border-[#dde2e8] p-5" role="status">
              <p className="text-[17px] font-semibold">{mode === "walk" && part >= 1 ? t("preparing") : t("loading")}</p>
              {mode === "walk" && (
                <>
                  <div className="mt-3 h-2 rounded-full bg-[#e3e8ee] overflow-hidden" role="progressbar" aria-label={t("loading")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}>
                    <div className="h-full w-full origin-left bg-[#0f6b4f] transition-transform duration-200" style={{ transform: `scaleX(${part})` }} />
                  </div>
                  <p className="mt-2 text-[14px] text-[#546173] tabular-nums">{t("loaded", { n: Math.round(part * SIZE_MB), t: SIZE_MB })}</p>
                  <button type="button" className={`${plain} mt-4 w-full`} onClick={() => setMode("pano")}>{t("toPano")}</button>
                </>
              )}
            </div>
          </div>
        )}

        {mode !== "flat" && (phase === "failed" || phase === "lost") && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white border border-[#dde2e8] p-5" role="alert">
              <p className="text-[16px] leading-relaxed">{t(phase)}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" className={primary} onClick={() => setAttempt((n) => n + 1)}>{t("retry")}</button>
                {mode === "walk" && <button type="button" className={`${plain} min-h-12`} onClick={() => setMode("pano")}>{t("toPano")}</button>}
              </div>
            </div>
          </div>
        )}

        {/* Bottom: pad on the left thumb, sit in the middle, the hint (or the slow-device offer) above them */}
        <div className="pointer-events-none absolute inset-x-3 bottom-0 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-3">
          {!gl && <p className="rounded-lg bg-white px-3 py-2 text-[14px] leading-normal border border-[#dde2e8]" role="status">{t("noGl")}</p>}
          {walking && slow && (
            <div className="pointer-events-auto rounded-xl bg-white border border-[#dde2e8] p-3 flex flex-wrap items-center justify-center gap-2" role="status">
              <p className="text-[15px] px-1">{t("slow")}</p>
              <button type="button" className={plain} onClick={() => setMode("pano")}>{t("toPano")}</button>
              <button type="button" className={plain} onClick={() => setSlow(false)}>{t("stay")}</button>
            </div>
          )}
          {(phase === "ready" || mode === "flat") && !slow && <p className="rounded-lg bg-[#0b1326]/80 text-white px-3 py-1.5 text-[13px] sm:text-[14px] leading-normal text-center">{hint}</p>}
          {walking && (
            <div className="w-full grid grid-cols-[1fr_auto_1fr] gap-3 items-center min-h-12">
              <div className="justify-self-start pointer-events-auto">{touch && !seat.seated && <WalkPad label={t("pad")} onMove={(f, r) => handle.current?.setStick(f, r)} />}</div>
              <div className="pointer-events-auto">
                {seat.near && (
                  <button type="button" className={primary} onClick={(e) => { handle.current?.toggleSeat(); e.currentTarget.blur(); }} data-testid="walk-sit">
                    <Armchair size={20} aria-hidden /> {t(seat.seated ? "stand" : "sit")}
                  </button>
                )}
              </div>
              <span />
            </div>
          )}
        </div>
      </div>
      <Sidebar isOpen={menuOpen} onClose={() => setMenuOpen(false)} activeItem="walk" onNavigate={goTo} />
    </div>
  );
}
