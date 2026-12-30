import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { ChevronDown, Footprints, Maximize2 } from "lucide-react";
import type { Pose } from "./stage";
import type { T } from "./strings";
import type { TourPoint } from "./tour";
import type { Stop } from "./PlanPanel";
import type { Part } from "./stretches";
import { groundAt } from "./walkGrid";

// One look for everything that lies on the picture: the navy of the header, white signs, green = on.
const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b1326]";
export const chip = "bg-[#0b1326]/85 text-white";
const pressable = "transition-[background-color,transform] duration-150 active:scale-95 motion-reduce:active:scale-100";
const onLight = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#2563c9]";
export const primary = `inline-flex items-center justify-center gap-2 min-h-12 px-5 rounded-xl bg-[#0f6b4f] hover:bg-[#0c5a42] active:bg-[#094634] text-white text-[16px] font-semibold transition-colors duration-150 ${onLight}`;
export const plain = `inline-flex items-center justify-center gap-2 min-h-12 px-4 rounded-xl bg-white hover:bg-[#eef2f6] active:bg-[#e3e8ee] border border-[#c3cbd5] text-[#142030] text-[15px] font-semibold transition-colors duration-150 ${onLight}`;

/** After a mouse click the keys belong to the walk again, not to the button. */
const press = (e: ReactMouseEvent<HTMLButtonElement>, then: () => void) => {
  then();
  if (e.detail) e.currentTarget.blur();
};

/** Small square button at the edge of the picture; its name shows beside it on hover and focus. */
export function EdgeButton({ label, icon, on, onClick, testid }: { label: string; icon: ReactNode; on?: boolean; onClick: () => void; testid?: string }) {
  return (
    <button type="button" onClick={(e) => press(e, onClick)} aria-label={label} aria-pressed={on} data-testid={testid} className={`group relative w-12 h-12 rounded-xl flex items-center justify-center ${on ? "bg-[#0f6b4f] text-white hover:bg-[#128061]" : `${chip} hover:bg-[#1c2a4a]`} ${pressable} ${focus}`}>
      {icon}
      <span aria-hidden className={`pointer-events-none absolute right-full mr-2 whitespace-nowrap rounded-lg px-2.5 py-1 text-[13px] leading-normal ${chip} opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150`}>{label}</span>
    </button>
  );
}

/** Action under the right thumb: sign with its word below. */
export function ActionButton({ label, icon, on, onClick, testid }: { label: string; icon: ReactNode; on?: boolean; onClick: () => void; testid?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-testid={testid}
      onClick={(e) => press(e, onClick)}
      className={`min-w-[4.25rem] h-[4.25rem] px-2 rounded-2xl flex flex-col items-center justify-center gap-0.5 text-white ${on ? "bg-[#0f6b4f] hover:bg-[#128061]" : "bg-[#0b1326]/85 hover:bg-[#1c2a4a]"} ${pressable} ${focus}`}
    >
      {icon}
      <span className="text-[13px] leading-normal font-medium whitespace-nowrap">{label}</span>
    </button>
  );
}

/** Works as long as it is held down. */
export function HoldButton({ label, icon, onHold, testid }: { label: string; icon: ReactNode; onHold: (on: boolean) => void; testid?: string }) {
  const off = () => onHold(false);
  return (
    <button
      type="button"
      data-testid={testid}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onHold(true);
      }}
      onPointerUp={off}
      onPointerCancel={off}
      onLostPointerCapture={off}
      onKeyDown={(e) => (e.key === " " || e.key === "Enter") && onHold(true)}
      onKeyUp={off}
      onBlur={off}
      onContextMenu={(e) => e.preventDefault()}
      style={{ touchAction: "none", WebkitTouchCallout: "none" }}
      className={`min-w-[4.25rem] h-[4.25rem] px-2 rounded-2xl flex flex-col items-center justify-center gap-0.5 text-white select-none bg-[#0b1326]/85 hover:bg-[#1c2a4a] active:bg-[#0f6b4f] ${pressable} ${focus}`}
    >
      {icon}
      <span className="text-[13px] leading-normal font-medium whitespace-nowrap">{label}</span>
    </button>
  );
}

/** On-screen stick: distance from the centre is the speed. Moves its knob itself, without React. */
export function Stick({ label, onMove }: { label: string; onMove: (forward: number, right: number) => void }) {
  const knob = useRef<HTMLSpanElement>(null);
  const id = useRef<number | null>(null);
  const R = 46;
  const put = (x: number, y: number) => {
    if (knob.current) knob.current.style.transform = `translate(${x}px, ${y}px)`;
    onMove(-y / R, x / R);
  };
  const track = (e: ReactPointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - b.left - b.width / 2;
    const y = e.clientY - b.top - b.height / 2;
    const k = Math.min(1, R / Math.max(1, Math.hypot(x, y)));
    put(x * k, y * k);
  };
  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== id.current) return;
    id.current = null;
    put(0, 0);
  };
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="walk-pad"
      className="relative w-36 h-36 rounded-full border-2 border-white/70 bg-[#0b1326]/45 select-none"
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
      <span ref={knob} className="absolute left-1/2 top-1/2 w-16 h-16 -ml-8 -mt-8 rounded-full bg-white flex items-center justify-center text-[#0f6b4f]">
        <Footprints size={26} aria-hidden />
      </span>
    </div>
  );
}

/** One of a few places or rooms, on the picture. The browser's own list, so it works with keys and on phones. */
export function Chooser({ label, value, options, onPick, testid }: { label: string; value: string; options: { id: string; name: string }[]; onPick: (id: string) => void; testid: string }) {
  return (
    <label className={`pointer-events-auto relative inline-flex items-center rounded-xl max-w-[calc(100vw-5.5rem)] ${chip} focus-within:ring-2 focus-within:ring-white`}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => {
          onPick(e.target.value);
          e.target.blur(); // the keys belong to the walk
        }}
        data-testid={testid}
        className="appearance-none bg-transparent min-h-12 pl-4 pr-11 text-[16px] font-semibold leading-normal truncate max-w-full cursor-pointer focus:outline-none"
      >
        {options.map((o) => <option key={o.id} value={o.id} className="text-[#142030] bg-white">{o.name}</option>)}
      </select>
      <ChevronDown size={19} className="pointer-events-none absolute right-3.5" aria-hidden />
    </label>
  );
}

export function Keys({ rows }: { rows: [string[], string][] }) {
  return (
    <ul className={`flex flex-wrap gap-x-5 gap-y-2 rounded-xl px-4 py-3 ${chip}`} data-testid="walk-keys">
      {rows.map(([keys, what]) => (
        <li key={what} className="flex items-center gap-2 text-[14px] leading-normal">
          <span className="flex gap-1">
            {keys.map((k) => (
              <kbd key={k} className="min-w-7 h-7 px-1.5 rounded-md border border-white/55 inline-flex items-center justify-center text-[13px] font-semibold" style={{ fontFamily: "inherit" }}>{k}</kbd>
            ))}
          </span>
          {what}
        </li>
      ))}
    </ul>
  );
}

export function Card({ role, children }: { role: "status" | "alert"; children: ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
      <div className="pointer-events-auto w-full max-w-sm rounded-2xl bg-white border border-[#dde2e8] p-5" role={role}>{children}</div>
    </div>
  );
}

/** Side of the large plan: what fits beside the list, or above it on a phone. */
export const mapSize = () => Math.round(Math.min(480, window.innerWidth - 50, window.innerHeight * (window.innerWidth < 640 ? 0.42 : 0.62)));
const NO_POINTS: TourPoint[] = [];
const NO_PARTS: Part[] = [];
/** Where people are now. Written every frame by the scene, read by the plan; never React state. */
export interface PoseLink {
  pose: Pose | null;
  move: ((p: Pose) => void) | null;
}
export const tell = (link: PoseLink, p: Pose) => {
  link.pose = p;
  link.move?.(p);
};

const NO_STOPS: Stop[] = [];
/**
 * Plan, north up, zoomed to `fit`: open ground, points, and where people stand and look. The marker and the km are
 * moved without React. Small: one button that opens the large one. Large (`stops`): numbered stops, each a button.
 */
export function Plan({ t, parts = NO_PARTS, points = NO_POINTS, fit = points, size: SIZE = 132, at, link, km, stops = NO_STOPS, onPick, onOpen }: { t: T; parts?: Part[]; points?: TourPoint[]; fit?: TourPoint[]; size?: number; at?: string; link: RefObject<PoseLink>; km?: (p: Pose) => string | null; stops?: Stop[]; onPick?: (id: string) => void; onOpen?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const marker = useRef<SVGGElement>(null);
  const sign = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ x: number; y: number; k: number } | null>(null);

  useEffect(() => {
    const open: [number, number][] = [];
    for (const { walk: w, offset: o } of parts)
      for (let j = 0; j < w.ny; j += 2) for (let i = 0; i < w.nx; i += 2) if (w.z[j * w.nx + i] !== null) open.push([w.x0 + i * w.cell + o[0], w.y0 + j * w.cell + o[1]]);
    const all = [...open, ...fit.map((p) => [p.pos[0], p.pos[1]] as [number, number])];
    if (!all.length) return setBox(null);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of all) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const k = (SIZE - 28) / Math.max(x1 - x0, y1 - y0, 14);
    const b = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k };
    setBox(b);
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const d = Math.min(3, window.devicePixelRatio || 1);
    c.width = c.height = SIZE * d;
    g.scale(d, d);
    g.fillStyle = "#8fa3bd";
    const s = Math.max(1.2, (parts[0]?.walk.cell ?? 0.15) * 2 * k + 0.6);
    for (const [x, y] of open) g.fillRect(SIZE / 2 + (x - b.x) * k - s / 2, SIZE / 2 - (y - b.y) * k - s / 2, s, s);
  }, [parts, fit, SIZE]);

  useEffect(() => {
    const l = link.current;
    if (!box) return;
    let told: string | null = null;
    l.move = (p) => {
      const now = km?.(p) ?? "";
      if (now !== told && sign.current) sign.current.textContent = told = now;
      marker.current?.setAttribute("transform", `translate(${(SIZE / 2 + (p.x - box.x) * box.k).toFixed(1)} ${(SIZE / 2 - (p.y - box.y) * box.k).toFixed(1)}) rotate(${((-p.yaw * 180) / Math.PI).toFixed(1)})`);
    };
    if (l.pose) l.move(l.pose);
    return () => {
      l.move = null;
    };
  }, [box, link, km, SIZE]);

  const xy = (x: number, y: number) => (box ? { cx: SIZE / 2 + (x - box.x) * box.k, cy: SIZE / 2 - (y - box.y) * box.k } : { cx: 0, cy: 0 });
  const put = (p: TourPoint) => xy(p.pos[0], p.pos[1]);
  const drawing = (
    <span className="relative block" style={{ width: SIZE, height: SIZE }}>
      <canvas ref={canvas} className="absolute inset-0 w-full h-full" aria-hidden />
      <svg className="absolute inset-0" width={SIZE} height={SIZE} aria-hidden>
        {points.flatMap((p) => p.links.map((id) => points.find((q) => q.id === id && p.id < id)).map((q) => q && <line key={`${p.id} ${q.id}`} x1={put(p).cx} y1={put(p).cy} x2={put(q).cx} y2={put(q).cy} stroke="#8fa3bd" strokeWidth={3} strokeLinecap="round" />))}
        {!stops.length && points.map((p) => (
          <circle key={p.id} {...put(p)} r={p.id === at ? 5 : 3.5} fill={p.id === at ? "#fff" : "#0b1326"} stroke="#fff" strokeWidth={1.5} />
        ))}
        <g ref={marker}>
          <path d="M0 0 L22 -11 A24.6 24.6 0 0 1 22 11 Z" fill="#fff" opacity="0.45" />
          <circle r="5.5" fill="#1fa37a" stroke="#fff" strokeWidth="2" />
        </g>
      </svg>
      <span aria-hidden className="absolute left-0 top-0 rounded-br-lg bg-[#0b1326] px-2 text-[12px] leading-5 font-semibold text-white">N</span>
    </span>
  );
  const strip = km && <span className="h-7 flex items-center justify-center text-[14px] font-semibold leading-none tabular-nums text-white"><span ref={sign} data-testid="walk-km" /></span>;
  const shell = `relative block rounded-xl overflow-hidden ${box ? "" : "hidden"} pointer-events-auto`;
  if (onOpen)
    return (
      <button type="button" onClick={onOpen} aria-label={t("openMap")} title={t("openMap")} data-testid="walk-plan" className={`${shell} bg-[#0b1326]/85 hover:bg-[#1c2a4a] ${focus}`} style={{ width: SIZE }}>
        {drawing}
        <span aria-hidden className="absolute right-0 top-0 rounded-bl-lg bg-[#0b1326] w-7 h-7 flex items-center justify-center text-white"><Maximize2 size={15} /></span>
        {strip}
      </button>
    );
  return (
    <div role="group" aria-label={t("plan")} data-testid="walk-plan-large" className={`${shell} bg-[#0b1326]`} style={{ width: SIZE }}>
      {drawing}
      {stops.map((s, i) => {
        const c = xy(s.at[0], s.at[1]);
        return (
          <button key={s.id} type="button" onClick={() => onPick?.(s.id)} aria-label={t("goTo", { name: s.name })} title={s.name} data-testid="walk-spot" tabIndex={-1} className="group absolute w-9 h-9 -ml-[18px] -mt-[18px] flex items-center justify-center" style={{ left: c.cx, top: c.cy }}>
            <span className={`w-6 h-6 rounded-full border-2 border-white text-[13px] font-semibold tabular-nums leading-none flex items-center justify-center ${s.id === at ? "bg-white text-[#0b1326]" : "bg-[#0f6b4f] text-white group-hover:bg-[#128061]"}`}>{i + 1}</span>
          </button>
        );
      })}
      {strip}
    </div>
  );
}
