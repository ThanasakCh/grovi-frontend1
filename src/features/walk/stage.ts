// Shared by both kinds of walk: canvas, renderer, drag to look, download with progress.
import * as THREE from "three";

export const SKY = "#cfe3ee";

/** `onBytes` gets the bytes of each piece as it arrives. */
export async function download(url: string, signal: AbortSignal, onBytes: (n: number) => void = () => undefined): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url, { signal });
  if (!res.ok || (res.headers.get("content-type") ?? "").includes("text/html")) throw new Error(`scene file ${res.status}`);
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A missing file on the host can answer with the app's HTML page: null then. */
export async function readJson(url: string, signal: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { signal });
  if (!r.ok || (r.headers.get("content-type") ?? "").includes("text/html")) return null;
  return r.json().catch(() => null) as Promise<unknown>;
}

/** Renderer with its own canvas inside `host`, following the host's size. */
export function stage(host: HTMLElement, fov: number, ratio: number, events: { onLost?: () => void; onSize?: () => void } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none;cursor:grab";
  canvas.setAttribute("aria-hidden", "true");
  host.appendChild(canvas);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.05, 500);
  let w = 1;
  let h = 1;
  const apply = () => {
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
  };
  const size = () => {
    w = Math.max(1, host.clientWidth);
    h = Math.max(1, host.clientHeight);
    // On a tall phone screen the same vertical angle would look through a slit: keep at least 56° across.
    const across = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(56) / 2) / (w / h));
    camera.fov = Math.min(92, Math.max(fov, THREE.MathUtils.radToDeg(across)));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    apply();
    events.onSize?.();
  };
  size();
  const ro = new ResizeObserver(size);
  ro.observe(host);
  let closing = false;
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    if (!closing) events.onLost?.();
  });
  return {
    renderer,
    canvas,
    scene,
    camera,
    get ratio() {
      return ratio;
    },
    get width() {
      return w;
    },
    get height() {
      return h;
    },
    setRatio(r: number) {
      if (r === ratio) return;
      ratio = r;
      apply();
    },
    dispose() {
      closing = true;
      renderer.setAnimationLoop(null);
      ro.disconnect();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
export type Stage = ReturnType<typeof stage>;

/** Point the camera from (x, y, z) in data axes along a heading. */
export function aimCamera(c: THREE.PerspectiveCamera, x: number, y: number, z: number, yaw: number, pitch: number) {
  c.position.set(x, z, -y);
  c.lookAt(x + Math.cos(yaw) * Math.cos(pitch), z + Math.sin(pitch), -(y + Math.sin(yaw) * Math.cos(pitch)));
}

/** Drag to look around (one pointer at a time); a press without moving is a tap. */
export function dragLook(canvas: HTMLCanvasElement, on: { move: (dx: number, dy: number, now: number) => void; end: (now: number) => void }) {
  let id: number | null = null;
  let x = 0;
  let y = 0;
  canvas.addEventListener("pointerdown", (e) => {
    if (id !== null) return;
    id = e.pointerId;
    x = e.clientX;
    y = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "grabbing";
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== id) return;
    on.move(e.clientX - x, e.clientY - y, performance.now());
    x = e.clientX;
    y = e.clientY;
  });
  const up = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = null;
    canvas.style.cursor = "grab";
    on.end(performance.now());
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
}

/** Keys that belong to the focused control: text and lists take all, the tabs only their arrows. */
export function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return Boolean(el?.closest?.("input, select, textarea") || (e.code.startsWith("Arrow") && el?.closest?.("[role=tablist]")));
}

/** Position on the plan: the page moves the marker itself, without React. */
export interface Pose {
  x: number;
  y: number;
  yaw: number;
}
