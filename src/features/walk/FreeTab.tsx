import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Armchair, ArrowDownToLine, ArrowUpFromLine, Eye, Footprints, Keyboard, PersonStanding, RotateCcw, UserRound, Vibrate, VibrateOff, Volume2, VolumeX, Waves, Zap } from "lucide-react";
import { ActionButton, Card, chip, EdgeButton, HoldButton, Keys, mapSize, Plan, plain, primary, Stick, tell, type PoseLink } from "./controls";
import { chainage, metresAt } from "./chainage";
import PlanPanel, { type Stop } from "./PlanPanel";
import type { T } from "./strings";
import { CHARACTER, type Part, type Place } from "./stretches";
import type { WalkHandle, WalkState } from "./freeWalk";
import { isWalkData } from "./walkGrid";
import type { Pose } from "./stage";

type Phase = "loading" | "ready" | "failed" | "lost";
const SOUND_KEY = "grovi.walk.sound";
const remembered = () => {
  try {
    return localStorage.getItem(SOUND_KEY);
  } catch {
    return null;
  }
};
const calm = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

export default function FreeTab({ t, en, place, chooser, paused, label, touch, onTour, rail }: { t: T; en: boolean; place: Place; chooser: React.ReactNode; paused: boolean; label: string; touch: boolean; onTour: () => void; rail: React.ReactNode }) {
  const stretches = place.stretches;
  const sizeMb = Math.round((stretches[0].bytes + CHARACTER.bytes) / 1e6);
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<WalkHandle | null>(null);
  const link = useRef<PoseLink>({ pose: null, move: null });
  const [phase, setPhase] = useState<Phase>("loading");
  const [attempt, setAttempt] = useState(0);
  const [part, setPart] = useState(0);
  const [state, setState] = useState<WalkState>({ near: false, seated: false, view: "first", running: false, swimming: false, under: false, hasHigh: false });
  const [parts, setParts] = useState<Part[]>([]);
  const [slow, setSlow] = useState(false);
  const [bob, setBob] = useState(() => !calm());
  const [run, setRun] = useState(false);
  const [hint, setHint] = useState(true);
  const [sound, setSound] = useState(() => remembered() !== "off");
  const [high, setHigh] = useState(false);
  const [moved, setMoved] = useState(false);
  const [map, setMap] = useState(false);
  const [veil, setVeil] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ac = new AbortController();
    let opened: WalkHandle | null = null;
    setPhase("loading");
    setPart(0);
    setSlow(false);
    setRun(false);
    void (async () => {
      try {
        const [lib, { readJson }] = await Promise.all([import("./freeWalk"), import("./stage")]);
        ac.signal.throwIfAborted();
        opened = await lib.openWalk(el, place, CHARACTER, ac.signal, {
          onProgress: setPart,
          onState: setState,
          onPose: (p) => tell(link.current, p),
          onMoved: () => setMoved(true),
          onSlow: () => setSlow(true),
          onLost: () => setPhase("lost"),
        });
        if (ac.signal.aborted) return opened.dispose();
        handle.current = opened;
        setPhase("ready");
        const walks = await Promise.all(stretches.map((s) => readJson(`${s.base}/${s.walk}`, ac.signal).catch(() => null)));
        if (!ac.signal.aborted) setParts(walks.flatMap((w, i) => (isWalkData(w) ? [{ walk: w, offset: stretches[i].offset }] : [])));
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
  }, [attempt, place, stretches]);

  useEffect(() => handle.current?.setPaused(paused || map), [paused, map, phase]);
  const axis = place.axis;
  const km = useCallback((m: number) => t("km", { km: chainage(m) }), [t]);
  const kmHere = useMemo(() => (axis ? (p: Pose) => km(metresAt(axis, p.x, p.y)) : undefined), [axis, km]);
  const stops = useMemo<Stop[]>(() => (place.spots ?? []).map((s) => ({ id: s.id, name: s.name[en ? 1 : 0], at: s.at, km: axis && km(metresAt(axis, ...s.at)) })), [place, axis, en, km]);
  // The picture dips for a moment, so that the jump reads as a jump and not as a fault.
  const jump = (id: string) => {
    const s = place.spots?.find((q) => q.id === id);
    setMap(false);
    if (!s) return;
    setVeil(true);
    window.setTimeout(() => {
      handle.current?.goTo(s.at, s.look);
      setVeil(false);
    }, calm() ? 0 : 180);
  };
  useEffect(() => handle.current?.setBob(bob), [bob, phase]);
  useEffect(() => handle.current?.setRunning(run), [run, phase]);
  useEffect(() => handle.current?.setHighWater(high), [high, phase]);
  useEffect(() => {
    handle.current?.setSound(sound);
    try {
      localStorage.setItem(SOUND_KEY, sound ? "on" : "off");
    } catch {
      // Private mode: the choice lasts for this visit.
    }
  }, [sound, phase]);
  // The help leaves by itself once people walk; the keyboard button brings it back.
  useEffect(() => {
    if (!moved) return;
    const id = window.setTimeout(() => setHint(false), 4000);
    return () => window.clearTimeout(id);
  }, [moved]);

  const ready = phase === "ready";
  return (
    <>
      <div ref={host} className="absolute inset-0" data-testid="walk-scene" data-phase={phase} role="img" aria-label={label} />
      <div aria-hidden className={`pointer-events-none absolute inset-0 bg-[#0b1326] transition-opacity duration-150 motion-reduce:transition-none ${veil ? "opacity-100" : "opacity-0"}`} />
      {/* Eyes below the muddy water: green-brown, lighter towards the surface. */}
      <div aria-hidden data-testid="walk-under" className={`pointer-events-none absolute inset-0 transition-opacity duration-150 motion-reduce:transition-none ${state.under ? "opacity-[0.88]" : "opacity-0"}`} style={{ background: "linear-gradient(#5d6a3c, #39431f 45%, #20260f)" }} />
      <div className="absolute right-3 top-3 flex flex-col gap-2">
        {rail}
        {ready && (
          <>
            <EdgeButton label={t("reset")} icon={<RotateCcw size={21} aria-hidden />} onClick={() => handle.current?.reset()} testid="walk-reset" />
            <EdgeButton label={t(sound ? "soundOff" : "soundOn")} icon={sound ? <Volume2 size={21} aria-hidden /> : <VolumeX size={21} aria-hidden />} onClick={() => setSound(!sound)} testid="walk-sound" />
            {state.hasHigh && <EdgeButton label={t(high ? "waterLow" : "waterHigh")} icon={<Waves size={21} aria-hidden />} on={high} onClick={() => setHigh(!high)} testid="walk-water" />}
            <EdgeButton label={t(bob ? "bobOff" : "bobOn")} icon={bob ? <Vibrate size={21} aria-hidden /> : <VibrateOff size={21} aria-hidden />} onClick={() => setBob(!bob)} testid="walk-bob" />
            {!touch && <EdgeButton label={t(hint ? "keysOff" : "keysOn")} icon={<Keyboard size={21} aria-hidden />} onClick={() => setHint(!hint)} testid="walk-keys-toggle" />}
          </>
        )}
      </div>

      {ready && (
        <div className="pointer-events-none absolute left-3 top-20 flex flex-col items-start gap-2">
          {chooser}
          {!map && <Plan t={t} parts={parts} link={link} km={kmHere} onOpen={() => setMap(true)} />}
        </div>
      )}
      {ready && map && (
        <PlanPanel t={t} title={place.name[en ? 1 : 0]} stops={stops} onPick={jump} onClose={() => setMap(false)} plan={<Plan t={t} parts={parts} link={link} km={kmHere} size={mapSize()} stops={stops} onPick={jump} />} />
      )}

      {ready && (
        <div className="pointer-events-none absolute inset-x-3 bottom-0 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3">
          {slow && (
            <div className="pointer-events-auto self-center rounded-xl bg-white border border-[#dde2e8] p-3 flex flex-wrap items-center justify-center gap-2" role="status">
              <p className="text-[15px] px-1">{t("slow")}</p>
              <button type="button" className={plain} onClick={onTour}>{t("toTour")}</button>
              <button type="button" className={plain} onClick={() => setSlow(false)}>{t("stay")}</button>
            </div>
          )}
          {touch && hint && !slow && <p className={`self-center rounded-lg px-3 py-1.5 text-[13px] sm:text-[14px] leading-normal text-center ${chip}`}>{t("hintTouch")}</p>}
          <div className="flex items-end justify-between gap-3">
            <div className="pointer-events-auto min-w-0">
              {touch ? (
                <div className={state.seated ? "invisible" : ""}><Stick label={t("pad")} onMove={(f, r) => handle.current?.setStick(f, r)} /></div>
              ) : (
                hint && <Keys rows={[[["W", "A", "S", "D"], t("walk")], [["Shift"], t("run")], [["Space"], t("jump")], ...(state.swimming ? [[["C"], t("dive")] as [string[], string]] : []), [["V"], t("view")], [["E"], t("sit")], [[t("drag")], t("look")]]} />
              )}
            </div>
            <div className="pointer-events-auto flex flex-wrap-reverse justify-end gap-2">
              {state.near && (
                <ActionButton label={t(state.seated ? "stand" : "sit")} icon={state.seated ? <PersonStanding size={24} aria-hidden /> : <Armchair size={24} aria-hidden />} onClick={() => handle.current?.toggleSeat()} testid="walk-sit" />
              )}
              <ActionButton label={t(state.view === "first" ? "viewThird" : "viewFirst")} icon={state.view === "first" ? <UserRound size={24} aria-hidden /> : <Eye size={24} aria-hidden />} onClick={() => handle.current?.toggleView()} testid="walk-view" />
              {state.swimming ? (
                <HoldButton label={t("dive")} icon={<ArrowDownToLine size={24} aria-hidden />} onHold={(on) => handle.current?.setDive(on)} testid="walk-dive" />
              ) : (
                !state.seated && <ActionButton label={t("jump")} icon={<ArrowUpFromLine size={24} aria-hidden />} onClick={() => handle.current?.jump()} testid="walk-jump" />
              )}
              {!state.seated && <ActionButton label={t("run")} icon={state.running ? <Zap size={24} aria-hidden /> : <Footprints size={24} aria-hidden />} on={state.running} onClick={() => setRun(!run)} testid="walk-run" />}
            </div>
          </div>
        </div>
      )}

      {phase === "loading" && (
        <Card role="status">
          <p className="text-[17px] font-semibold">{t(part >= 1 ? "preparing" : "loading")}</p>
          <div className="mt-3 h-2 rounded-full bg-[#e3e8ee] overflow-hidden" role="progressbar" aria-label={t("loading")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}>
            <div className="h-full w-full origin-left bg-[#0f6b4f] transition-transform duration-200" style={{ transform: `scaleX(${part})` }} />
          </div>
          <p className="mt-2 text-[14px] text-[#546173] tabular-nums">{t("loaded", { n: Math.round(part * sizeMb), t: sizeMb })}</p>
        </Card>
      )}
      {(phase === "failed" || phase === "lost") && (
        <Card role="alert">
          <p className="text-[16px] leading-relaxed">{t(phase)}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={primary} onClick={() => setAttempt((n) => n + 1)}>{t("retry")}</button>
            <button type="button" className={plain} onClick={onTour}>{t("toTour")}</button>
          </div>
        </Card>
      )}
    </>
  );
}
