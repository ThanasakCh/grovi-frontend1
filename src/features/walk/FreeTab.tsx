import { useEffect, useRef, useState } from "react";
import { Armchair, Eye, Footprints, Keyboard, PersonStanding, RotateCcw, UserRound, Vibrate, VibrateOff, Zap } from "lucide-react";
import { ActionButton, Card, chip, EdgeButton, Keys, Plan, plain, primary, Stick, tell, type PoseLink } from "./controls";
import type { T } from "./strings";
import { CHARACTER, type Part, type Place } from "./stretches";
import type { WalkHandle, WalkState } from "./freeWalk";
import { isWalkData } from "./walkGrid";

type Phase = "loading" | "ready" | "failed" | "lost";
const calm = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

export default function FreeTab({ t, place, chooser, paused, label, touch, onTour, rail }: { t: T; place: Place; chooser: React.ReactNode; paused: boolean; label: string; touch: boolean; onTour: () => void; rail: React.ReactNode }) {
  const stretches = place.stretches;
  const sizeMb = Math.round((stretches[0].bytes + CHARACTER.bytes) / 1e6);
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<WalkHandle | null>(null);
  const link = useRef<PoseLink>({ pose: null, move: null });
  const [phase, setPhase] = useState<Phase>("loading");
  const [attempt, setAttempt] = useState(0);
  const [part, setPart] = useState(0);
  const [state, setState] = useState<WalkState>({ near: false, seated: false, view: "first", running: false });
  const [parts, setParts] = useState<Part[]>([]);
  const [slow, setSlow] = useState(false);
  const [bob, setBob] = useState(() => !calm());
  const [run, setRun] = useState(false);
  const [hint, setHint] = useState(true);
  const [moved, setMoved] = useState(false);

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
        opened = await lib.openWalk(el, stretches, CHARACTER, ac.signal, {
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
        const walks = await Promise.all(stretches.map((s) => readJson(`${s.base}/walk.json`, ac.signal).catch(() => null)));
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
  }, [attempt, stretches]);

  useEffect(() => handle.current?.setPaused(paused), [paused, phase]);
  useEffect(() => handle.current?.setBob(bob), [bob, phase]);
  useEffect(() => handle.current?.setRunning(run), [run, phase]);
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
      <div className="absolute right-3 top-3 flex flex-col gap-2">
        {rail}
        {ready && (
          <>
            <EdgeButton label={t("reset")} icon={<RotateCcw size={21} aria-hidden />} onClick={() => handle.current?.reset()} testid="walk-reset" />
            <EdgeButton label={t(bob ? "bobOff" : "bobOn")} icon={bob ? <Vibrate size={21} aria-hidden /> : <VibrateOff size={21} aria-hidden />} onClick={() => setBob(!bob)} testid="walk-bob" />
            {!touch && <EdgeButton label={t(hint ? "keysOff" : "keysOn")} icon={<Keyboard size={21} aria-hidden />} onClick={() => setHint(!hint)} testid="walk-keys-toggle" />}
          </>
        )}
      </div>

      {ready && (
        <div className="pointer-events-none absolute left-3 top-14 flex flex-col items-start gap-2">
          {chooser}
          <Plan t={t} parts={parts} link={link} />
        </div>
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
                hint && <Keys rows={[[["W", "A", "S", "D"], t("walk")], [["Shift"], t("run")], [["V"], t("view")], [["E"], t("sit")], [[t("drag")], t("look")]]} />
              )}
            </div>
            <div className="pointer-events-auto flex flex-wrap-reverse justify-end gap-2">
              {state.near && (
                <ActionButton label={t(state.seated ? "stand" : "sit")} icon={state.seated ? <PersonStanding size={24} aria-hidden /> : <Armchair size={24} aria-hidden />} onClick={() => handle.current?.toggleSeat()} testid="walk-sit" />
              )}
              <ActionButton label={t(state.view === "first" ? "viewThird" : "viewFirst")} icon={state.view === "first" ? <UserRound size={24} aria-hidden /> : <Eye size={24} aria-hidden />} onClick={() => handle.current?.toggleView()} testid="walk-view" />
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
