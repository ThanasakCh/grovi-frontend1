import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Armchair, CornerUpRight, MapPin } from "lucide-react";
import { chainage } from "./chainage";
import { Card, chip, Chooser, mapSize, plain, Plan, primary, tell, type PoseLink } from "./controls";
import PlanPanel, { type Stop } from "./PlanPanel";
import type { T } from "./strings";
import { PICTURE, TOUR, TOUR_METRES } from "./stretches";
import { isTour, roomsOf, type TourData, type TourLink, type TourPoint } from "./tour";
import type { TourHandle } from "./tour360";

type Phase = "loading" | "ready" | "failed" | "lost";

export default function TourTab({ t, en, wide, paused, label }: { t: T; en: boolean; wide: boolean; paused: boolean; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<TourHandle | null>(null);
  const link = useRef<PoseLink>({ pose: null, move: null });
  const [phase, setPhase] = useState<Phase>("loading");
  const [attempt, setAttempt] = useState(0);
  const [tour, setTour] = useState<TourData | null>(null);
  const [here, setHere] = useState<{ point: TourPoint; links: TourLink[] } | null>(null);
  const [arrow, setArrow] = useState(true);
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
        const raw = await readJson(`${TOUR.base}/${TOUR.data}`, ac.signal);
        const data = isTour(raw) ? raw : lib.onePicture(PICTURE.slice(PICTURE.lastIndexOf("/") + 1));
        ac.signal.throwIfAborted();
        opened = await lib.openTour(el, TOUR.base, data, ac.signal, {
          onPoint: (point, links) => {
            setHere({ point, links });
            setNote(null);
          },
          onWait: (w) => setNote(w ? "nextPicture" : null),
          onArrow: setArrow,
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

  const [map, setMap] = useState(false);
  useEffect(() => handle.current?.setPaused(paused || map), [paused, map, phase]);

  const many = Boolean(tour && tour.points.length > 1);
  const rooms = useMemo(() => (tour ? roomsOf(tour) : []), [tour]);
  const room = here?.point.room;
  const inRoom = useMemo(() => tour?.points.filter((p) => p.room === room), [tour, room]);
  const nameOf = (p: TourPoint) => (en && p.name_en) || p.name;
  const hereId = here?.point.id;
  const kmOf = useCallback((id?: string) => (id && id in TOUR_METRES ? t("km", { km: chainage(TOUR_METRES[id]) }) : ""), [t]);
  const kmHere = useCallback(() => kmOf(hereId), [kmOf, hereId]);
  const plan = tour && !map && <Plan t={t} points={tour.points} fit={inRoom} size={wide ? 160 : 116} at={hereId} link={link} km={kmHere} onOpen={() => setMap(true)} />;
  const stops: Stop[] = map ? [...(inRoom ?? [])].sort((a, b) => (TOUR_METRES[a.id] ?? 0) - (TOUR_METRES[b.id] ?? 0)).map((p) => ({ id: p.id, name: nameOf(p), km: kmOf(p.id), at: [p.pos[0], p.pos[1]] })) : [];
  const jump = (id: string) => {
    setMap(false);
    handle.current?.go(id);
  };
  return (
    <>
      <div ref={host} className="absolute inset-0" data-testid="tour-scene" data-phase={phase} role="img" aria-label={label} />
      {phase === "ready" && here?.links.map(({ to }) => (
        <button
          key={to.id}
          type="button"
          ref={(el) => handle.current?.place(to.id, el)}
          onClick={() => handle.current?.go(to.id)}
          aria-label={t("goTo", { name: nameOf(to) })}
          data-testid="tour-arrow"
          style={{ visibility: "hidden" }}
          className="group absolute left-0 top-0 w-28 h-20 rounded-2xl flex items-end justify-center cursor-pointer hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className={`translate-y-[85%] max-w-44 truncate rounded-lg px-2.5 py-1 text-[13px] leading-normal ${chip}`}>{nameOf(to)}</span>
        </button>
      ))}
      {phase === "ready" && many && wide && (
        <div className="pointer-events-none absolute left-3 bottom-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {plan}
        </div>
      )}
      {phase === "ready" && many && here && (
        <div className="pointer-events-none absolute left-3 top-14 max-w-[calc(100%-5.5rem)] flex flex-col items-start gap-2">
          {rooms.length > 1 && room && (
            <Chooser label={t("chooseRoom")} value={room} options={rooms.map((r) => ({ id: r.room, name: en ? r.room_en : r.room }))} onPick={(id) => handle.current?.go(rooms.find((r) => r.room === id)?.start.id ?? "")} testid="tour-room" />
          )}
          <p className={`max-w-full flex items-center gap-2 rounded-xl px-3.5 py-2 text-[16px] leading-normal ${chip}`} aria-live="polite" data-testid="tour-name">
            {here.point.seat ? <Armchair size={18} className="shrink-0" aria-hidden /> : <MapPin size={18} className="shrink-0" aria-hidden />} <span className="truncate">{nameOf(here.point)}</span>
          </p>
          {!wide && plan}
        </div>
      )}
      {phase === "ready" && (
        <div className={`pointer-events-none absolute bottom-0 right-3 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-2 ${many && wide ? "left-[11.75rem] sm:items-end" : "left-3"}`}>
          {many && !arrow && (
            <button type="button" className={`${plain} pointer-events-auto`} onClick={(e) => { handle.current?.findArrow(); e.currentTarget.blur(); }} data-testid="tour-find">
              <CornerUpRight size={19} aria-hidden /> {t("findArrow")}
            </button>
          )}
          <p className={`rounded-lg px-3 py-1.5 text-[13px] sm:text-[14px] leading-normal ${chip}`} role="status">{note ? t(note) : t(many ? "hintTour" : "hintStill")}</p>
        </div>
      )}
      {phase === "ready" && map && tour && here && (
        <PlanPanel t={t} title={(en ? here.point.room_en : room) ?? t("map")} stops={stops} here={hereId} onPick={jump} onClose={() => setMap(false)} plan={<Plan t={t} points={tour.points} fit={inRoom} size={mapSize()} at={hereId} link={link} km={kmHere} stops={stops} onPick={jump} />} />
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
