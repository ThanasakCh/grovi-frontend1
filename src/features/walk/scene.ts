// The 3D part of the walk page (three.js + Spark, Gaussian splats). Imported only when a scene is opened, so
// none of this weighs on the rest of the app.
import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { groundAt, isWalkData, moveDelta, seatInReach, stepTo, type Seat, type WalkData } from "./walkGrid";

const SKY = "#cfe3ee";
/** Used for the progress when the server does not send a length. */
const SPLAT_BYTES = 17_636_887;

export interface SceneEvents {
  /** 0..1 while downloading; 1 means the file is here and is being prepared. */
  onProgress?: (part: number) => void;
  onSeat?: (s: { near: boolean; seated: boolean }) => void;
  /** The device cannot keep up even at the lowest sharpness. */
  onSlow?: () => void;
  onLost?: () => void;
}
export interface SceneHandle {
  /** On-screen stick: forward and right, -1..1. */
  setStick: (forward: number, right: number) => void;
  toggleSeat: () => void;
  reset: () => void;
  /** Keys are ignored while a menu covers the scene. */
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

async function download(url: string, signal: AbortSignal, onPart: (part: number) => void): Promise<Uint8Array> {
  const res = await fetch(url, { signal });
  if (!res.ok || (res.headers.get("content-type") ?? "").includes("text/html")) throw new Error(`scene file ${res.status}`);
  const total = Number(res.headers.get("content-length")) || SPLAT_BYTES;
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onPart(Math.min(0.99, got / total));
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Renderer with its own canvas inside `host`, following the host's size. */
function stage(host: HTMLElement, fov: number, maxRatio: number, onLost?: () => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none;cursor:grab";
  canvas.setAttribute("aria-hidden", "true");
  host.appendChild(canvas);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.05, 500);
  let ratio = Math.min(window.devicePixelRatio || 1, maxRatio);
  const size = () => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  size();
  const ro = new ResizeObserver(size);
  ro.observe(host);
  let closing = false;
  const lost = (e: Event) => {
    e.preventDefault();
    if (!closing) onLost?.();
  };
  canvas.addEventListener("webglcontextlost", lost);
  return {
    renderer,
    canvas,
    scene,
    camera,
    get ratio() {
      return ratio;
    },
    setRatio(r: number) {
      ratio = r;
      size();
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

/** Drag to look around (one pointer at a time). */
function dragLook(canvas: HTMLCanvasElement, look: (dx: number, dy: number) => void) {
  let id: number | null = null;
  let x = 0;
  let y = 0;
  const down = (e: PointerEvent) => {
    if (id !== null) return;
    id = e.pointerId;
    x = e.clientX;
    y = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "grabbing";
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    look(e.clientX - x, e.clientY - y);
    x = e.clientX;
    y = e.clientY;
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = null;
    canvas.style.cursor = "grab";
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
}

const KEYS: Record<string, [number, number]> = {
  KeyW: [1, 0], ArrowUp: [1, 0], KeyS: [-1, 0], ArrowDown: [-1, 0],
  KeyD: [0, 1], ArrowRight: [0, 1], KeyA: [0, -1], ArrowLeft: [0, -1],
};

export async function openWalk(host: HTMLElement, base: string, signal: AbortSignal, ev: SceneEvents): Promise<SceneHandle> {
  const [walk, bytes] = await Promise.all([
    fetch(`${base}/walk.json`, { signal }).then((r) => {
      if (!r.ok) throw new Error(`walk.json ${r.status}`);
      return r.json() as Promise<unknown>;
    }),
    download(`${base}/bridge.sog`, signal, (p) => ev.onProgress?.(p)),
  ]);
  if (!isWalkData(walk)) throw new Error("walk.json is not a walking surface");
  const w: WalkData = walk;
  signal.throwIfAborted();
  ev.onProgress?.(1);

  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  const st = stage(host, 68, coarse ? 1.25 : 1.5, ev.onLost);
  const spark = new SparkRenderer({ renderer: st.renderer });
  st.scene.add(spark);
  const mesh = new SplatMesh({ fileBytes: bytes, fileName: "bridge.sog" });
  mesh.rotation.x = -Math.PI / 2; // data z up → three.js y up
  st.scene.add(mesh);
  const free = () => {
    mesh.dispose();
    spark.dispose();
    st.dispose();
  };
  try {
    await mesh.initialized;
    signal.throwIfAborted();
  } catch (err) {
    free();
    throw err;
  }

  let p: [number, number, number] = [...w.start.pos];
  let yaw = w.start.look;
  let pitch = -0.08;
  let seat: Seat | null = null;
  let eyeZ: number | null = null;
  let stick: [number, number] = [0, 0];
  let paused = false;
  let told = "";
  const held = new Set<string>();

  const reset = () => {
    p = [w.start.pos[0], w.start.pos[1], groundAt(w, w.start.pos[0], w.start.pos[1]) ?? w.start.pos[2]];
    yaw = w.start.look;
    pitch = -0.08;
    seat = null;
    eyeZ = null;
  };
  reset();
  const toggleSeat = () => {
    if (seat) {
      seat = null;
      return;
    }
    seat = seatInReach(w, p[0], p[1]);
    if (seat) {
      yaw = seat.look;
      pitch = -0.12;
    }
  };

  const keyDown = (e: KeyboardEvent) => {
    if (paused || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "KeyE" && !e.repeat) toggleSeat();
    if (!KEYS[e.code]) return;
    e.preventDefault();
    held.add(e.code);
  };
  const keyUp = (e: KeyboardEvent) => held.delete(e.code);
  const release = () => held.clear();
  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("blur", release);
  dragLook(st.canvas, (dx, dy) => {
    yaw += dx * 0.0042;
    pitch = Math.max(-1.2, Math.min(1.1, pitch + dy * 0.0036));
  });

  let last = performance.now();
  let frames = 0;
  let span = 0;
  let slow = 0;
  let warm = 0;
  st.renderer.setAnimationLoop((now) => {
    const real = (now - last) / 1000;
    last = now;
    const dt = Math.min(0.1, Math.max(0, real));
    if (!seat && !paused) {
      let [f, r] = stick;
      for (const k of held) {
        f += KEYS[k][0];
        r += KEYS[k][1];
      }
      const [dx, dy] = moveDelta(yaw, Math.max(-1, Math.min(1, f)), Math.max(-1, Math.min(1, r)), dt);
      if (dx || dy) p = stepTo(w, p, dx, dy);
    }
    const at = seat ? seat.pos : p;
    const target = at[2] + (seat ? seat.eye : w.eyeHeight);
    eyeZ = eyeZ === null ? target : eyeZ + (target - eyeZ) * (1 - Math.exp(-dt * 12));
    st.camera.position.set(at[0], eyeZ, -at[1]);
    st.camera.lookAt(at[0] + Math.cos(yaw) * Math.cos(pitch), eyeZ + Math.sin(pitch), -(at[1] + Math.sin(yaw) * Math.cos(pitch)));
    const near = Boolean(seat || seatInReach(w, p[0], p[1]));
    const say = `${near}|${Boolean(seat)}`;
    if (say !== told) {
      told = say;
      ev.onSeat?.({ near, seated: Boolean(seat) });
    }
    if (import.meta.env.DEV) host.dataset.walk = JSON.stringify({ x: p[0], y: p[1], z: p[2], yaw, seat: seat?.id ?? null, ratio: st.ratio });
    st.renderer.render(st.scene, st.camera);

    // Sharpness follows the device: lower the pixel ratio when it cannot keep up. A gap over 1 s is a hidden tab.
    if (real > 1) {
      frames = span = 0;
      return;
    }
    frames++;
    span += real;
    if (span >= 2) {
      const fps = frames / span;
      if (import.meta.env.DEV) host.dataset.fps = fps.toFixed(1);
      frames = span = 0;
      if (warm++ < 1) return; // the first seconds still sort and upload
      if (fps >= 20) slow = 0;
      else if (st.ratio > 0.65) st.setRatio(Math.max(0.6, st.ratio * 0.75));
      else if (fps < 9 && ++slow === 2) ev.onSlow?.();
    }
  });

  return {
    setStick: (f, r) => {
      stick = [f, r];
    },
    toggleSeat,
    reset,
    setPaused: (v) => {
      paused = v;
      held.clear();
      stick = [0, 0];
    },
    dispose: () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", release);
      free();
    },
  };
}

/** The still 360° picture: look around only. For devices that cannot run the walk. */
export async function openPanorama(host: HTMLElement, url: string, signal: AbortSignal): Promise<{ dispose: () => void }> {
  const tex = await new THREE.TextureLoader().loadAsync(url);
  signal.throwIfAborted();
  tex.colorSpace = THREE.SRGBColorSpace;
  const st = stage(host, 72, 2);
  const geo = new THREE.SphereGeometry(50, 64, 40);
  geo.scale(-1, 1, 1);
  const mat = new THREE.MeshBasicMaterial({ map: tex });
  st.scene.add(new THREE.Mesh(geo, mat));
  let yaw = 0;
  let pitch = 0;
  let id = 0;
  const draw = () => {
    id = 0;
    st.camera.lookAt(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.sin(yaw) * Math.cos(pitch));
    st.renderer.render(st.scene, st.camera);
  };
  const ask = () => {
    if (!id) id = requestAnimationFrame(draw);
  };
  dragLook(st.canvas, (dx, dy) => {
    yaw += dx * 0.0032;
    pitch = Math.max(-1.35, Math.min(1.35, pitch + dy * 0.0032));
    ask();
  });
  const ro = new ResizeObserver(ask);
  ro.observe(host);
  ask();
  return {
    dispose: () => {
      cancelAnimationFrame(id);
      ro.disconnect();
      geo.dispose();
      mat.dispose();
      tex.dispose();
      st.dispose();
    },
  };
}
