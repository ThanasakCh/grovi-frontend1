import { useEffect, useRef, useState } from "react";
import { Armchair, MapPin } from "lucide-react";
import { Card, chip, Plan, primary, tell, type PoseLink } from "./controls";
import type { T } from "./strings";
import { PICTURE, TOUR } from "./stretches";
import { isTour, type TourData, type TourLink, type TourPoint } from "./tour";
import type { TourHandle } from "./tour360";

type Phase = "loading" | "ready" | "failed" | "lost";

export default function TourTab({ t, paused, label }: { t: T; paused: boolean; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<TourHandle | null>(null);
  const link = useRef<PoseLink>({ pose: null, move: null });
  const [phase, setPhase] = useState<Phase>("loading");
  const [attempt, setAttempt] = useState(0);
  const [tour, setTour] = useState<TourData | null>(null);
  const [here, setHere] = useState<{ point: TourPoint; links: TourLink[] } | null>(null);
  const [note, setNote] = useState<"nextPicture" | "missed" | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ac = new AbortController();
    let opened: TourHandle | null = null;
    setPhase("loading");
    setNote(null);
    void (async () => {
      try {
        const [lib, { readJson }] = await Promise.all([import("./tour360"), import("./stage")]);
        const raw = await readJson(`${TOUR.base}/tour.json`, ac.signal);
        const data = isTour(raw) ? raw : lib.onePicture(PICTURE.slice(PICTURE.lastIndexOf("/") + 1));
        ac.signal.throwIfAborted();
        opened = await lib.openTour(el, TOUR.base, data, ac.signal, {
          onPoint: (point, links) => {
            setHere({ point, links });
            setNote(null);
          },
          onWait: (w) => setNote(w ? "nextPicture" : null),
          onMiss: () => setNote("missed"),
          onPose: (p) => tell(link.current, p),
          onLost: () => setPhase("lost"),
        });
        if (ac.signal.aborted) return opened.dispose();
        handle.current = opened;
        setTour(data);
        setPhase("ready");
      } catch (err) {
        if (ac.signal.aborted) return;
        console.warn("360 view:", err instanceof Error ? err.message : "failed");
        setPhase("failed");
      }
    })();
    return () => {
      ac.abort();
      handle.current = null;
      opened?.dispose();
    };
  }, [attempt]);

  useEffect(() => handle.current?.setPaused(paused), [paused, phase]);

  const many = Boolean(tour && tour.points.length > 1);
  return (
    <>
      <div ref={host} className="absolute inset-0" data-testid="tour-scene" data-phase={phase} role="img" aria-label={label} />
      {phase === "ready" && here?.links.map(({ to }) => (
        <button
          key={to.id}
          type="button"
          ref={(el) => handle.current?.place(to.id, el)}
          onClick={() => handle.current?.go(to.id)}
          aria-label={t("goTo", { name: to.name })}
          data-testid="tour-arrow"
          style={{ visibility: "hidden" }}
          className="group absolute left-0 top-0 w-28 h-20 rounded-2xl flex items-end justify-center cursor-pointer hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className={`translate-y-[85%] max-w-44 truncate rounded-lg px-2.5 py-1 text-[13px] leading-normal ${chip}`}>{to.name}</span>
        </button>
      ))}
      {phase === "ready" && many && tour && (
        <div className="pointer-events-none absolute left-3 bottom-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Plan t={t} points={tour.points} at={here?.point.id} link={link} onPick={(id) => handle.current?.go(id)} />
        </div>
      )}
      {phase === "ready" && many && here && (
        <p className={`pointer-events-none absolute left-3 top-14 max-w-[calc(100%-5.5rem)] flex items-center gap-2 rounded-xl px-3.5 py-2 text-[17px] font-semibold leading-normal ${chip}`} aria-live="polite" data-testid="tour-name">
          {here.point.seat ? <Armchair size={19} className="shrink-0" aria-hidden /> : <MapPin size={19} className="shrink-0" aria-hidden />} <span className="truncate">{here.point.name}</span>
        </p>
      )}
      {phase === "ready" && (
        <div className={`pointer-events-none absolute bottom-0 right-3 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col ${many ? "left-[10rem] items-end" : "left-3 items-center"}`}>
          <p className={`rounded-lg px-3 py-1.5 text-[13px] sm:text-[14px] leading-normal ${chip}`} role="status">{note ? t(note) : t(many ? "hintTour" : "hintStill")}</p>
        </div>
      )}
      {phase === "loading" && <Card role="status"><p className="text-[17px] font-semibold">{t("loadingTour")}</p></Card>}
      {(phase === "failed" || phase === "lost") && (
        <Card role="alert">
          <p className="text-[16px] leading-relaxed">{t(phase)}</p>
          <button type="button" className={`${primary} mt-4`} onClick={() => setAttempt((n) => n + 1)}>{t("retry")}</button>
        </Card>
      )}
    </>
  );
}
