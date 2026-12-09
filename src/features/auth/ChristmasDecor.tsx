// Seasonal Christmas look for the sign-in page (/auth) only.
// To remove it: delete this file and ChristmasDecor.css, then the import and the two
// <Christmas… /> lines in AuthPage.tsx.
// Everything here is decoration: aria-hidden, pointer-events none, no React state per frame.
import React, { useEffect, useRef } from "react";
import "./ChristmasDecor.css";

/* ------------------------------------------------------------------ snow */

type Flake = {
  x: number;
  y: number;
  r: number; // core radius, CSS px
  vy: number; // px per second
  sway: number; // sideways sway amplitude, px per second
  freq: number;
  phase: number;
  alpha: number;
  crystal: boolean;
  rot: number;
  vr: number;
  front: boolean; // drawn on the canvas in front of the card: few, small, faint
};

// far, middle, near: small and slow at the back, a few larger and faster at the front
const LAYERS = [
  { share: 0.56, r: [0.9, 1.6], vy: [12, 20], sway: 6, alpha: 0.8 },
  { share: 0.31, r: [1.8, 2.7], vy: [21, 33], sway: 11, alpha: 0.92 },
  { share: 0.13, r: [3.0, 4.6], vy: [33, 50], sway: 17, alpha: 1 },
];

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// A white flake with a soft cool rim so it still reads on a white page.
function makeDotSprite(px: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const g = c.getContext("2d")!;
  const h = px / 2;
  const grad = g.createRadialGradient(h, h, 0, h, h, h);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.34, "rgba(252,254,255,1)");
  grad.addColorStop(0.44, "rgba(150,184,222,0.88)");
  grad.addColorStop(0.66, "rgba(130,168,210,0.3)");
  grad.addColorStop(1, "rgba(150,182,218,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, px, px);
  return c;
}

// A six-armed crystal, outlined in pale blue under white.
function makeCrystalSprite(px: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const g = c.getContext("2d")!;
  const h = px / 2;
  const arm = h * 0.86;
  const draw = (stroke: string, w: number) => {
    g.strokeStyle = stroke;
    g.lineWidth = w;
    g.lineCap = "round";
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const pt = (d: number, side: number) => [
        h + cos * d - sin * side,
        h + sin * d + cos * side,
      ];
      g.beginPath();
      g.moveTo(h, h);
      g.lineTo(h + cos * arm, h + sin * arm);
      for (const [d, s] of [
        [0.5, 0.22],
        [0.72, 0.16],
      ]) {
        const [bx, by] = pt(arm * d, 0);
        const [lx, ly] = pt(arm * (d + 0.16), arm * s);
        const [rx, ry] = pt(arm * (d + 0.16), -arm * s);
        g.moveTo(bx, by);
        g.lineTo(lx, ly);
        g.moveTo(bx, by);
        g.lineTo(rx, ry);
      }
      g.stroke();
    }
  };
  draw("rgba(120,160,205,0.55)", px * 0.11);
  draw("rgba(255,255,255,1)", px * 0.05);
  return c;
}

// Two canvases, one loop: the back one (behind the card) carries the full snowfall, the front one
// only a few small faint flakes so the card's fields and labels stay perfectly readable.
function Snowfall() {
  const backRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const back = backRef.current;
    const front = frontRef.current;
    const bctx = back?.getContext("2d");
    const fctx = front?.getContext("2d");
    if (!back || !front || !bctx || !fctx) return;

    const dot = makeDotSprite(64);
    const crystal = makeCrystalSprite(64);
    const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let reduced = Boolean(motionQuery?.matches);

    let w = 0;
    let h = 0;
    let flakes: Flake[] = [];
    let raf = 0;
    let last = 0;
    let t = 0;

    const newFlake = (anyHeight: boolean, inFront: boolean): Flake => {
      const roll = Math.random();
      const layer = inFront
        ? 0
        : roll < LAYERS[0].share
        ? 0
        : roll < LAYERS[0].share + LAYERS[1].share
        ? 1
        : 2;
      const L = LAYERS[layer];
      const r = inFront ? rand(1.0, 1.7) : rand(L.r[0], L.r[1]);
      return {
        x: Math.random() * w,
        y: anyHeight ? Math.random() * h : -r * 6,
        r,
        vy: rand(L.vy[0], L.vy[1]),
        sway: L.sway * rand(0.6, 1.2),
        freq: rand(0.35, 0.9),
        phase: Math.random() * Math.PI * 2,
        alpha: inFront ? rand(0.45, 0.65) : L.alpha * rand(0.7, 1),
        crystal: layer === 2 && Math.random() < 0.3,
        rot: Math.random() * Math.PI,
        vr: rand(-0.4, 0.4),
        front: inFront,
      };
    };

    // Flake count follows the viewport area, so a phone draws far fewer than a desktop.
    // About 375 on a 1440 x 900 desktop, about 95 on a 390 x 844 phone.
    const targetCount = () => {
      const n = Math.round((w * h) / 3450);
      const cap = Math.max(60, Math.min(420, n));
      return reduced ? Math.round(cap * 0.3) : cap;
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5); // soft sprites: no need for more
      w = back.clientWidth;
      h = back.clientHeight;
      for (const [c, x] of [
        [back, bctx],
        [front, fctx],
      ] as const) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        x.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const n = targetCount();
      const nFront = Math.round(n / 14);
      if (flakes.length > n) flakes.length = n;
      // spread over the whole page from the first frame, no empty band at the top
      while (flakes.length < n) flakes.push(newFlake(true, flakes.length < nFront));
      for (const f of flakes) {
        if (f.x > w) f.x = Math.random() * w;
        if (f.y > h) f.y = Math.random() * h;
      }
    };

    const draw = () => {
      bctx.clearRect(0, 0, w, h);
      fctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        const ctx = f.front ? fctx : bctx;
        ctx.globalAlpha = f.alpha;
        if (f.crystal) {
          const s = f.r * 4.2;
          ctx.save();
          ctx.translate(f.x, f.y);
          ctx.rotate(f.rot);
          ctx.drawImage(crystal, -s / 2, -s / 2, s, s);
          ctx.restore();
        } else {
          const s = f.r * 5.4;
          ctx.drawImage(dot, f.x - s / 2, f.y - s / 2, s, s);
        }
      }
      bctx.globalAlpha = 1;
      fctx.globalAlpha = 1;
    };

    const step = (now: number) => {
      // About 30 updates a second is plenty for slow snow and halves the canvas work.
      if (last && now - last < 30) {
        raf = requestAnimationFrame(step);
        return;
      }
      const dt = Math.min(0.08, last ? (now - last) / 1000 : 0.033);
      last = now;
      t += dt;
      const wind = 4 + Math.sin(t * 0.07) * 6;
      for (const f of flakes) {
        f.y += f.vy * dt;
        f.x += (Math.sin(t * f.freq + f.phase) * f.sway + wind * (f.r / 3)) * dt;
        f.rot += f.vr * dt;
        if (f.y > h + f.r * 6) {
          Object.assign(f, newFlake(false, f.front));
        }
        if (f.x > w + 10) f.x = -10;
        else if (f.x < -10) f.x = w + 10;
      }
      draw();
      raf = requestAnimationFrame(step);
    };

    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const start = () => {
      stop();
      if (reduced) {
        draw(); // still flakes, no motion
        return;
      }
      if (document.visibilityState === "hidden") return;
      last = 0;
      raf = requestAnimationFrame(step);
    };

    let resizeRaf = 0;
    const onResize = () => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resize();
        if (reduced) draw();
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") stop();
      else start();
    };
    const onMotion = () => {
      reduced = Boolean(motionQuery?.matches);
      resize();
      start();
    };

    resize();
    start();
    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    motionQuery?.addEventListener?.("change", onMotion);
    return () => {
      stop();
      cancelAnimationFrame(resizeRaf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      motionQuery?.removeEventListener?.("change", onMotion);
    };
  }, []);

  return (
    <>
      <canvas
        ref={backRef}
        aria-hidden="true"
        className="fixed left-0 top-16 lg:top-20 w-full h-[calc(100%-4rem)] lg:h-[calc(100%-5rem)] pointer-events-none"
        style={{ zIndex: 1 }}
      />
      <canvas
        ref={frontRef}
        aria-hidden="true"
        className="fixed left-0 top-16 lg:top-20 w-full h-[calc(100%-4rem)] lg:h-[calc(100%-5rem)] pointer-events-none"
        style={{ zIndex: 20 }}
      />
    </>
  );
}

/* ------------------------------------------------------- lights under the header */

const BULBS = ["#f2b632", "#d6404e", "#2e9e68", "#3aa0e0"];
const SEG = 96;
const SEGMENTS = 28; // 28 x 96 px covers screens up to 2688 px wide

function HeaderLights() {
  const wires: React.ReactNode[] = [];
  const bulbs: React.ReactNode[] = [];
  const glows: React.ReactNode[][] = [[], [], []];
  for (let s = 0; s < SEGMENTS; s++) {
    const x0 = s * SEG;
    wires.push(
      <path
        key={s}
        d={`M${x0},1.5 Q${x0 + SEG / 2},15 ${x0 + SEG},1.5`}
        fill="none"
        stroke="#35524a"
        strokeWidth="1.1"
        opacity="0.75"
      />
    );
    [0.25, 0.5, 0.75].forEach((tt, i) => {
      const k = s * 3 + i;
      const x = x0 + SEG * tt;
      const y = (1 - tt) * (1 - tt) * 1.5 + 2 * tt * (1 - tt) * 15 + tt * tt * 1.5;
      const color = BULBS[k % BULBS.length];
      bulbs.push(
        <g key={k}>
          <rect x={x - 1.3} y={y - 0.5} width="2.6" height="2.6" rx="0.6" fill="#35524a" />
          <ellipse cx={x} cy={y + 5} rx="2.3" ry="3.4" fill={color} />
          <ellipse cx={x - 0.7} cy={y + 4} rx="0.7" ry="1.2" fill="#fff" opacity="0.7" />
        </g>
      );
      // The glow is HTML, not SVG, so its fade runs on the compositor without repainting the SVG.
      glows[k % 3].push(
        <span
          key={k}
          className="xmas-glow"
          style={{
            left: x - 7,
            top: y - 2,
            background: `radial-gradient(circle, ${color}8c 0%, ${color}00 70%)`,
          }}
        />
      );
    });
  }
  return (
    <div
      aria-hidden="true"
      className="fixed left-0 right-0 top-16 lg:top-20 h-6 overflow-hidden pointer-events-none"
      style={{ zIndex: 40 }}
    >
      <div className="relative" style={{ width: SEG * SEGMENTS, height: 24 }}>
        {/* three groups twinkle out of phase: three animated layers instead of one per bulb */}
        {glows.map((g, i) => (
          <div
            key={i}
            className="xmas-glow-anim absolute inset-0"
            style={{ animationDelay: `${-i * 1.13}s` }}
          >
            {g}
          </div>
        ))}
        <svg
          className="absolute inset-0"
          width={SEG * SEGMENTS}
          height="24"
          viewBox={`0 0 ${SEG * SEGMENTS} 24`}
        >
          {wires}
          {bulbs}
        </svg>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- backdrop */

// Wintry sky behind the card, snow, and the string of lights under the header.
// Rendered before the page's grid pattern so the grid stays on top of the sky tint.
export function ChristmasBackdrop() {
  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(120% 70% at 50% 0%, rgba(255,255,255,0.9) 0%, rgba(255,255,255,0) 60%), linear-gradient(180deg, #f3f8fd 0%, #e9f1fa 55%, #dbe8f5 100%)",
        }}
      />
      <Snowfall />
      <HeaderLights />
    </>
  );
}

/* --------------------------------------------------------- winter scene */

const NEAR = { dark: "#1b5a40", light: "#247252", trunk: "#5a3a28" };
const FAR = { dark: "#7ea59b", light: "#93b7ae", trunk: "#7ea59b" };

function PineSymbol({ id, c }: { id: string; c: typeof NEAR }) {
  return (
    <symbol id={id} viewBox="0 0 100 160">
      <rect x="44" y="132" width="12" height="26" rx="2" fill={c.trunk} />
      <path d="M50,62 L97,136 Q74,128 50,138 Q26,128 3,136 Z" fill={c.dark} />
      <path d="M50,62 L97,136 Q74,128 50,138 Z" fill={c.light} />
      <path d="M50,24 L86,86 Q68,79 50,88 Q32,79 14,86 Z" fill={c.dark} />
      <path d="M50,24 L86,86 Q68,79 50,88 Z" fill={c.light} />
      <path d="M50,0 L76,44 Q63,39 50,46 Q37,39 24,44 Z" fill={c.dark} />
      <path d="M50,0 L76,44 Q63,39 50,46 Z" fill={c.light} />
      {/* snow */}
      <path d="M50,0 L61,19 Q57,16 54,20 Q51,16 48,21 Q44,16 39,19 Z" fill="#fff" />
      <path d="M37.5,45 Q50,50 62.5,45 L66,52 Q61,49.5 58,54 Q54,50.5 50,55 Q46,50.5 42,54 Q39,49.5 34,52 Z" fill="#fff" />
      <path d="M35,85 Q50,90 65,85 L70,93 Q64,89.5 60,95 Q55,90.5 50,96 Q45,90.5 40,95 Q36,89.5 30,93 Z" fill="#fff" />
      <path d="M76,44 Q70,40 66,42 L72,37 Z" fill="#fff" opacity="0.9" />
      <path d="M86,86 Q79,82 74,84 L81,78 Z" fill="#fff" opacity="0.9" />
      <path d="M97,136 Q89,131 83,133 L91,126 Z" fill="#fff" opacity="0.9" />
    </symbol>
  );
}

// [centre x, width] on the far hill (y = top of hill there) and near hills
const FAR_TREES: [number, number, number][] = [
  [60, 22, 146], [88, 18, 145], [250, 24, 140], [278, 18, 139], [560, 22, 141], [600, 18, 140],
  [1130, 22, 129], [1158, 18, 128], [1340, 24, 124], [1368, 18, 125], [1610, 22, 136],
  [1640, 18, 135], [1830, 24, 130], [1858, 18, 131],
];
const NEAR_TREES: [number, number, number][] = [
  [140, 56, 176], [190, 40, 175], [420, 64, 174], [474, 44, 174], [536, 36, 173], [655, 50, 172],
  [697, 36, 173], [1068, 56, 176], [1110, 40, 175], [1300, 46, 170], [1386, 62, 172],
  [1436, 44, 173], [1690, 58, 171], [1736, 40, 170], [1846, 52, 172],
];

const TREE_LIGHTS: [number, number, number][] = [
  [44, 30, 0], [58, 37, 1], [35, 66, 3], [55, 72, 0], [68, 61, 2], [27, 80, 1], [72, 82, 3],
  [24, 118, 2], [42, 124, 0], [62, 112, 1], [78, 124, 3], [50, 102, 2], [33, 104, 0], [88, 130, 1],
];

function Star({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (Math.PI / 5) * i;
    const rr = i % 2 === 0 ? r : r * 0.45;
    pts.push(`${(x + Math.cos(a) * rr).toFixed(2)},${(y + Math.sin(a) * rr).toFixed(2)}`);
  }
  return <polygon points={pts.join(" ")} fill={fill} />;
}

function Sparkle({ x, y, s, o }: { x: number; y: number; s: number; o: number }) {
  return (
    <path
      d={`M${x},${y - s} Q${x},${y} ${x + s},${y} Q${x},${y} ${x},${y + s} Q${x},${y} ${x - s},${y} Q${x},${y} ${x},${y - s} Z`}
      fill="#e9b949"
      opacity={o}
    />
  );
}

// A reindeer in flight, facing left, centred on its body.
function Reindeer({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx="0" cy="0" rx="10.5" ry="4.3" />
      <path d="M-6,-2.5 L-11.5,-9.5 L-8.5,-11 L-3,-3 Z" />
      <ellipse cx="-13.2" cy="-10.6" rx="4" ry="2.2" transform="rotate(-18 -13.2 -10.6)" />
      <path d="M-10.5,-12 l2.6,-2.4 l-0.4,3 Z" />
      <g fill="none" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-11.6,-12.4 l0.6,-5.4 l-2.6,-2.2 M-11.2,-16 l2.4,-2" />
        <path d="M-13,-12.2 l-1.4,-4.8 l-3,-1.2 M-14,-15.6 l-1.2,-2.6" />
      </g>
      <g fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-7,2 L-13.5,4.5 L-16,2.5" />
        <path d="M-4.5,3 L-11,7.5" />
        <path d="M7,2 L14,4.5" />
        <path d="M5,3 L11.5,8 L13.5,7" />
      </g>
      <path d="M10,-2.5 l3.6,-2.6 l-1,3.4 Z" />
    </g>
  );
}

function SleighTeam() {
  const ink = "#17406a";
  return (
    <g fill={ink} stroke={ink}>
      <g>
        {/* reins */}
        <path d="M1203,47 L1172,50 L1144,44 L1116,38" fill="none" strokeWidth="0.8" opacity="0.8" />
        <Reindeer x={1166} y={54} />
        <Reindeer x={1138} y={48} />
        <Reindeer x={1110} y={42} />
        {/* sleigh */}
        <g transform="translate(1196,56)" strokeWidth="0">
          <path d="M2,10 C1,4 4,0 10,0 H18 L20,-4 H34 C37,-4 38,0 37,4 L35,10 Z" />
          <path d="M0,15 H36 M0,15 C-5,15 -6,9 -1,8 M6,10 V15 M29,10 V15" fill="none" strokeWidth="1.6" strokeLinecap="round" />
          <ellipse cx="33" cy="-8" rx="5.2" ry="6.2" />
          <circle cx="24" cy="-6" r="6" />
          <circle cx="22" cy="-14" r="3.6" />
          <path d="M18.6,-16 Q22.5,-24.5 29.5,-21 L26.2,-15.2 Z" />
          <circle cx="30" cy="-20.6" r="1.5" />
          <path d="M20,-7 L11,-9" fill="none" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      </g>
      {/* trail of sparkles */}
      <g stroke="none">
        <Sparkle x={1246} y={62} s={3.2} o={0.9} />
        <Sparkle x={1262} y={58} s={2.4} o={0.7} />
        <Sparkle x={1276} y={64} s={2} o={0.55} />
        <Sparkle x={1291} y={59} s={1.6} o={0.4} />
        <Sparkle x={1305} y={65} s={1.3} o={0.28} />
      </g>
    </g>
  );
}

function Cabin() {
  // base of the walls at (905, 196)
  return (
    <g transform="translate(905,196)">
      <rect x="8" y="-44" width="84" height="46" fill="#8a5634" />
      {[-37, -30, -23, -16, -9, -2].map((y) => (
        <line key={y} x1="8" x2="92" y1={y} y2={y} stroke="#6f4329" strokeWidth="1.1" />
      ))}
      <circle cx="30" cy="-24" r="30" fill="url(#xm-window-glow)" />
      {/* window */}
      <rect x="20" y="-33" width="21" height="17" rx="1.5" fill="url(#xm-window)" stroke="#53331f" strokeWidth="1.6" />
      <path d="M30.5,-33 V-16 M20,-24.5 H41" stroke="#8a5634" strokeWidth="1.4" />
      <rect x="18" y="-17" width="25" height="3.2" rx="1.6" fill="#fff" />
      {/* door with wreath */}
      <path d="M58,2 V-22 a8,8 0 0 1 16,0 V2 Z" fill="#4a2e20" />
      <circle cx="66" cy="-20" r="4.2" fill="none" stroke="#1f6b45" strokeWidth="2.4" />
      <path d="M66,-16.4 l-2.4,1.8 l0.4,-2.8 Z M66,-16.4 l2.4,1.8 l-0.4,-2.8 Z" fill="#c8323f" />
      <circle cx="71.5" cy="-11" r="0.9" fill="#e9b949" />
      {/* roof and its snow */}
      <path d="M0,-42 L50,-74 L100,-42 Z" fill="#5b3a29" />
      <rect x="70" y="-82" width="10" height="24" fill="#7b4b30" />
      <rect x="68" y="-85" width="14" height="5.5" rx="2.7" fill="#fff" />
      <path
        d="M-6,-41 L50,-80 L106,-41 Q103,-36.5 98,-39 Q94,-34.5 89,-38.5 Q83,-35 78,-38.5 Q72,-34 66,-38.5 Q60,-35.5 55,-38.5 Q49,-34 43,-38.5 Q37,-35.5 32,-38.5 Q26,-34 20,-38.5 Q14,-35.5 9,-38.5 Q3,-34.5 -1,-38.5 Q-5,-36 -6,-41 Z"
        fill="#fff"
      />
      <path d="M50,-80 L106,-41 Q103,-36.5 98,-39 Q94,-34.5 89,-38.5 Q83,-35 78,-38.5 Q72,-34 66,-38.5 Q60,-35.5 55,-38.5 L50,-38 Z" fill="#e4eef8" />
      {/* smoke */}
      <g fill="none" stroke="#c3d3e3" strokeLinecap="round" opacity="0.8">
        <path d="M75,-90 C70,-97 80,-103 74,-111 C69,-118 78,-123 73,-130" strokeWidth="3" />
        <path d="M78,-96 C83,-103 76,-108 81,-115" strokeWidth="2" opacity="0.6" />
      </g>
      {/* lights along the eaves */}
      {Array.from({ length: 12 }, (_, i) => {
        const x = 2 + i * 8.6;
        const y = -36.6 + (i % 2) * 1.2;
        const c = i % BULBS.length;
        return (
          <g key={i}>
            <circle
              cx={x}
              cy={y}
              r="4.5"
              fill={`url(#xm-glow-s${c})`}
            />
            <circle cx={x} cy={y} r="1.5" fill={BULBS[c]} />
          </g>
        );
      })}
    </g>
  );
}

function ChristmasTree() {
  // the pine symbol scaled to 92 x 147, at x 744
  const s = 0.92;
  const ox = 744;
  const oy = 52;
  return (
    <g>
      <use href="#xm-pine" x={ox} y={oy} width={100 * s} height={160 * s} />
      <g transform={`translate(${ox},${oy}) scale(${s})`}>
        <path d="M27,76 Q50,88 73,70" fill="none" stroke="#e9b949" strokeWidth="1.3" opacity="0.9" />
        <path d="M17,122 Q50,136 84,112" fill="none" stroke="#e9b949" strokeWidth="1.3" opacity="0.9" />
        {TREE_LIGHTS.map(([x, y, c], i) => (
          <g key={i}>
            <circle
              cx={x}
              cy={y}
              r="6"
              fill={`url(#xm-glow-s${c})`}
            />
            <circle cx={x} cy={y} r="2.2" fill={BULBS[c]} />
          </g>
        ))}
      </g>
      <circle cx={ox + 46} cy={oy - 1} r="13" fill="url(#xm-star-glow)" />
      <Star x={ox + 46} y={oy - 1} r={8.5} fill="#f0b429" />
    </g>
  );
}

function Gifts() {
  return (
    <g transform="translate(822,194)">
      <rect x="0" y="-20" width="24" height="20" rx="1.5" fill="#0c4a6e" />
      <rect x="10" y="-20" width="4" height="20" fill="#e9b949" />
      <rect x="0" y="-12" width="24" height="3.2" fill="#e9b949" />
      <path d="M12,-20 C6,-27 3,-21 12,-20 C21,-21 18,-27 12,-20 Z" fill="#f0c250" />
      <rect x="30" y="-25" width="21" height="25" rx="1.5" fill="#1d7a4b" />
      <rect x="38.5" y="-25" width="4" height="25" fill="#f6e7c8" />
      <path d="M40.5,-25 C35,-32 31.5,-26 40.5,-25 C49.5,-26 46,-32 40.5,-25 Z" fill="#fff3da" />
      <rect x="18" y="-13" width="18" height="13" rx="1.5" fill="#b8293a" />
      <rect x="25.5" y="-13" width="3.2" height="13" fill="#f6e7c8" />
      <rect x="18" y="-8" width="18" height="2.6" fill="#f6e7c8" />
      <path d="M27,-13 C23,-18 20.5,-14 27,-13 C33.5,-14 31,-18 27,-13 Z" fill="#fff3da" />
    </g>
  );
}

function Snowman() {
  return (
    <g transform="translate(1530,0)">
      <ellipse cx="0" cy="203" rx="22" ry="4" fill="#c9d9ea" opacity="0.6" />
      <circle cx="0" cy="188" r="16" fill="#fff" stroke="#cbdbeb" strokeWidth="1.2" />
      <circle cx="0" cy="164" r="11.5" fill="#fff" stroke="#cbdbeb" strokeWidth="1.2" />
      <circle cx="0" cy="146" r="8.5" fill="#fff" stroke="#cbdbeb" strokeWidth="1.2" />
      <path d="M-8,153 Q0,158 8,153 L8.5,156.5 Q0,161 -8.5,156.5 Z" fill="#b8293a" />
      <path d="M4,156 L7,168 L10.5,166 L7.5,155 Z" fill="#b8293a" />
      <rect x="-8" y="137" width="16" height="2.8" rx="1" fill="#0c4a6e" />
      <rect x="-5.5" y="126" width="11" height="12" rx="1.2" fill="#0c4a6e" />
      <circle cx="-3" cy="144.5" r="1.1" fill="#17406a" />
      <circle cx="3" cy="144.5" r="1.1" fill="#17406a" />
      <path d="M0,147 L9,149 L0,149.5 Z" fill="#e8873a" />
      <circle cx="0" cy="162" r="1.2" fill="#17406a" />
      <circle cx="0" cy="168" r="1.2" fill="#17406a" />
      <g stroke="#6b4a33" strokeWidth="1.5" strokeLinecap="round" fill="none">
        <path d="M-11,162 L-26,154 M-21,157 L-24,151" />
        <path d="M11,162 L25,153 M20,156 L22,150" />
      </g>
    </g>
  );
}

// Winter scene along the bottom of the page. On phones and tablets it is in normal flow after the page
// content, so it sits at the end of the scroll and never covers the form. On desktop widths it takes no
// height of its own (ChristmasDecor.css pulls it up by its own height): it lies along the bottom of the
// page behind the card, showing beside and below it, so the page does not need scrolling for it.
export function ChristmasScene() {
  return (
    <div
      aria-hidden="true"
      className="xmas-scene relative w-full shrink-0 pointer-events-none select-none"
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 w-full h-full"
        viewBox="0 0 1920 240"
        preserveAspectRatio="xMidYMax slice"
      >
        <defs>
          <PineSymbol id="xm-pine" c={NEAR} />
          <PineSymbol id="xm-pine-far" c={FAR} />
          {BULBS.map((c, i) => (
            <radialGradient key={c} id={`xm-glow-s${i}`}>
              <stop offset="0" stopColor={c} stopOpacity="0.6" />
              <stop offset="1" stopColor={c} stopOpacity="0" />
            </radialGradient>
          ))}
          <radialGradient id="xm-window-glow">
            <stop offset="0" stopColor="#ffc861" stopOpacity="0.45" />
            <stop offset="1" stopColor="#ffc861" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="xm-window" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffe9a8" />
            <stop offset="1" stopColor="#f6b84a" />
          </linearGradient>
          <radialGradient id="xm-star-glow">
            <stop offset="0" stopColor="#ffd56a" stopOpacity="0.7" />
            <stop offset="1" stopColor="#ffd56a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="xm-moon-glow">
            <stop offset="0.35" stopColor="#fff6dc" stopOpacity="0.9" />
            <stop offset="1" stopColor="#fff6dc" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* moon behind the sleigh: in the middle on phones and tablets; on desktop widths moved to the right,
            clear of the card that lies over the middle of the scene */}
        {["lg:hidden", "hidden lg:block"].map((cls, i) => (
          <g key={cls} className={cls} transform={i ? "translate(560,10)" : undefined}>
            <circle cx="1222" cy="58" r="58" fill="url(#xm-moon-glow)" />
            <circle cx="1222" cy="58" r="25" fill="#fffaf0" />
            <circle cx="1213" cy="52" r="4" fill="#f3ead2" opacity="0.7" />
            <circle cx="1230" cy="66" r="2.6" fill="#f3ead2" opacity="0.6" />
            <SleighTeam />
          </g>
        ))}

        {/* far hill and its trees */}
        <path
          d="M0,150 C160,128 320,136 480,140 C640,144 760,118 960,124 C1160,130 1300,112 1480,128 C1640,142 1800,122 1920,132 V240 H0 Z"
          fill="#cfdeee"
        />
        {FAR_TREES.map(([x, w, top], i) => (
          <use key={i} href="#xm-pine-far" x={x - w / 2} y={top + 5 - w * 1.6} width={w} height={w * 1.6} />
        ))}

        {/* middle hill */}
        <path
          d="M0,184 C200,168 380,176 560,172 C720,168 820,180 960,178 C1100,176 1240,166 1420,172 C1600,178 1760,166 1920,174 V240 H0 Z"
          fill="#e7f0f9"
          stroke="#d3e1ef"
          strokeWidth="1.2"
        />
        {NEAR_TREES.map(([x, w, top], i) => (
          <use key={i} href="#xm-pine" x={x - w / 2} y={top + 12 - w * 1.6} width={w} height={w * 1.6} />
        ))}
        {/* tree, cabin and gifts: in the middle on phones and tablets; on desktop widths moved to the left,
            clear of the card that lies over the middle of the scene */}
        {["lg:hidden", "hidden lg:block"].map((cls, i) => (
          <g key={cls} className={cls} transform={i ? "translate(-712,0)" : undefined}>
            <ChristmasTree />
            <Cabin />
            <Gifts />
          </g>
        ))}
        <Snowman />

        {/* front snow bank */}
        <path
          d="M0,214 C240,206 480,209 660,205 C780,201 860,197 960,197 C1060,197 1140,201 1260,205 C1480,211 1700,205 1920,211 V240 H0 Z"
          fill="#fbfdff"
        />
        <path
          d="M0,214 C240,206 480,209 660,205 C780,201 860,197 960,197 C1060,197 1140,201 1260,205 C1480,211 1700,205 1920,211"
          fill="none"
          stroke="#c6d8ea"
          strokeWidth="1.5"
        />
      </svg>
    </div>
  );
}
