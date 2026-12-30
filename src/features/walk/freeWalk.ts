// "เดินอิสระ": walk through the splat scene in first or third person (three.js + Spark). Loaded only when opened.
import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { blobShadow, loadCharacter, plainFigure, SLIDE_DROP_M } from "./character";
import { clamp, damp, ease, Look, Sharpness, turnTo } from "./motion";
import { FRONT_M, Sitting, SEAT_M } from "./sitting";
import { aimCamera, download, dragLook, readJson, SKY, stage, typing, type Pose } from "./stage";
import { Body } from "./body";
import { Effects, highWater } from "./effects";
import { addFlow } from "./flow";
import { Sound, type Floor } from "./sound";
import { SWIM_M } from "./terrain";
import { distanceTo, DROP_BEYOND_M, joined, LOAD_WITHIN_M, type Part, type Place, type Stretch } from "./stretches";
import { isWalkData, moveSpeed, roomBehind, RUN_SPEED, seatInReach, stepTo, WALK_SPEED, type Seat, type WalkData } from "./walkGrid";

export type View = "first" | "third";
export interface WalkState {
  near: boolean;
  seated: boolean;
  view: View;
  running: boolean;
  swimming: boolean;
  /** The eyes are below the water. */
  under: boolean;
  /** The place has a second, higher water level to choose. */
  hasHigh: boolean;
}
export interface WalkEvents {
  /** 0..1 while downloading; 1 means the file is here and is being prepared. */
  onProgress?: (part: number) => void;
  onState?: (s: WalkState) => void;
  onPose?: (p: Pose) => void;
  /** First step taken. */
  onMoved?: () => void;
  /** The device cannot keep up even at the lowest sharpness. */
  onSlow?: () => void;
  onLost?: () => void;
}
export interface WalkHandle {
  /** On-screen stick: forward and right, -1..1. */
  setStick: (forward: number, right: number) => void;
  setRunning: (on: boolean) => void;
  setBob: (on: boolean) => void;
  toggleSeat: () => void;
  jump: () => void;
  setDive: (on: boolean) => void;
  setHighWater: (on: boolean) => void;
  setSound: (on: boolean) => void;
  toggleView: () => void;
  reset: () => void;
  /** Stand at a fixed point; ignored where the ground is closed. */
  goTo: (at: [number, number], yaw: number) => void;
  /** Keys are ignored while a menu covers the scene. */
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}
interface Loaded extends Part {
  stretch: Stretch;
  mesh: SplatMesh | null;
  high: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null;
  extra: Extra | null;
  busy: AbortController | null;
  tries: number;
}

const KEYS: Record<string, [number, number]> = {
  KeyW: [1, 0], ArrowUp: [1, 0], KeyS: [-1, 0], ArrowDown: [-1, 0],
  KeyD: [0, 1], ArrowRight: [0, 1], KeyA: [0, -1], ArrowLeft: [0, -1],
};
const BEHIND_M = 2.6;
const SHARP_AFTER_MS = 200;
/** Standing still, the scene gets (nearly) all its splats back: nothing has to be smooth then, and leaves and grass show their detail. */
const DETAIL_AFTER_MS = 300;
/** A slow breath needs few frames; the time goes into sharpness instead. */
const REST_FRAME_MS = 60;
/** The water flows at rest, too; the pause between two pictures leaves the card at least as much time as it works. */
const FLOW_FRAME_MS = 50;

interface Files {
  splat: Uint8Array;
  models: { name: string; mesh: ArrayBuffer; map: Uint8Array<ArrayBuffer> }[];
  background: Uint8Array<ArrayBuffer> | null;
}
async function fetchStretch(s: Stretch, signal: AbortSignal, count?: (n: number) => void): Promise<Files> {
  const get = (f: string) => download(`${s.base}/${f}`, signal, count);
  const [splat, background, models] = await Promise.all([
    get(s.splat),
    s.background ? get(s.background) : null,
    Promise.all((s.models ?? []).map(async (m) => {
      const [mesh, map] = await Promise.all([get(m.mesh), get(m.map)]);
      return { name: m.mesh, mesh: mesh.buffer, map };
    })),
  ]);
  return { splat, background, models };
}

interface Extra {
  models: THREE.Group;
  background: THREE.Texture | null;
  dispose: () => void;
}
async function picture(file: Uint8Array<ArrayBuffer>): Promise<THREE.Texture> {
  const url = URL.createObjectURL(new Blob([file], { type: "image/jpeg" }));
  try {
    const t = await new THREE.TextureLoader().loadAsync(url);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** The real models (light painted in, so drawn as they are) and the far background. */
async function buildExtra(f: Files): Promise<Extra> {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const models = new THREE.Group();
  const maps: THREE.Texture[] = [];
  await Promise.all(f.models.map(async (m) => {
    const [gltf, map] = await Promise.all([new GLTFLoader().parseAsync(m.mesh, ""), picture(m.map)]);
    map.flipY = false;
    map.anisotropy = 8;
    maps.push(map);
    const paint = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, toneMapped: false });
    gltf.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.material = paint;
        o.userData.floor = m.name.startsWith("path") ? "gravel" : "wood";
      }
    });
    models.add(gltf.scene);
  }));
  const background = f.background ? await picture(f.background) : null;
  if (background) background.mapping = THREE.EquirectangularReflectionMapping;
  return {
    models,
    background,
    dispose: () => {
      models.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      });
      for (const m of maps) m.dispose();
      background?.dispose();
    },
  };
}

/** Transparent canvas over the scene for the person and their shadow. */
function personLayer(host: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setClearColor(0, 0);
  // Under water the body is out of sight; the water itself is part of the scene below and cannot hide it.
  const surface = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  let size = "";
  return {
    scene,
    draw(camera: THREE.Camera, w: number, h: number, on: boolean, water: number | null) {
      surface.constant = -(water ?? 0);
      renderer.clippingPlanes = water === null ? [] : [surface];
      renderer.domElement.style.visibility = on ? "visible" : "hidden";
      if (!on) return;
      if (size !== `${w}x${h}`) {
        size = `${w}x${h}`;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.setSize(w, h, false);
      }
      renderer.render(scene, camera);
    },
    dispose() {
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}

export async function openWalk(host: HTMLElement, place: Place, character: { url: string; bytes: number }, signal: AbortSignal, ev: WalkEvents): Promise<WalkHandle> {
  const { stretches } = place;
  const home = stretches[0];
  let got = 0;
  const count = (n: number) => {
    got += n;
    ev.onProgress?.(Math.min(0.99, got / (home.bytes + character.bytes)));
  };
  const [walks, files, person] = await Promise.all([
    Promise.all(stretches.map((s) => readJson(`${s.base}/${s.ground ?? s.walk}`, signal))),
    fetchStretch(home, signal, count),
    // Without the runner people still walk, as a plain figure.
    download(character.url, signal, count).then((b) => loadCharacter(b.buffer)).catch((err: unknown) => {
      signal.throwIfAborted();
      console.warn("3D walk: runner", err instanceof Error ? err.message : "failed");
      return plainFigure();
    }),
  ]);
  const parts: Loaded[] = [];
  stretches.forEach((stretch, i) => {
    const walk = walks[i];
    if (isWalkData(walk)) parts.push({ stretch, walk, offset: stretch.offset, mesh: null, high: null, extra: null, busy: null, tries: 0 });
    else if (!i) throw new Error("walk.json is not a walking surface");
  });
  signal.throwIfAborted();
  ev.onProgress?.(1);

  const w: WalkData = parts[0].walk;
  const at0 = parts[0].offset;
  const start: [number, number, number] = [w.start.pos[0] + at0[0], w.start.pos[1] + at0[1], w.start.pos[2] + at0[2]];
  const seats: Seat[] = parts.flatMap((p) => p.walk.seats.map((s) => ({ ...s, id: `${p.stretch.id}/${s.id}`, pos: [s.pos[0] + p.offset[0], s.pos[1] + p.offset[1], s.pos[2] + p.offset[2]] as [number, number, number] })));
  const shown = () => parts.filter((p) => p.mesh);
  let high = false;
  const ground = joined(shown, w.maxStep, w.cell, () => high);

  const roams = Boolean(w.water);

  const small = Boolean(window.matchMedia?.("(pointer: coarse)").matches);
  const calm = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const full = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.25);
  const sharp = new Sharpness(small ? 0.8 : 0.6, small ? 0.5 : 0.4, Math.min(full, small ? 1.2 : 1));
  let dirty = true;
  const st = stage(host, 68, full, { onLost: ev.onLost, onSize: () => (dirty = true) });
  const spark = new SparkRenderer({ renderer: st.renderer, onDirty: () => (dirty = true), maxStdDev: Math.sqrt(5), lodSplatCount: small ? 250_000 : 400_000 });
  const splats = { moving: small ? 250_000 : 400_000, still: small ? 500_000 : 2_500_000 };
  st.scene.add(spark);
  const flow = place.axis && place.stream ? addFlow(spark.material as THREE.ShaderMaterial, place.axis, place.stream.level, place.stream.half) : null;
  // The person has a layer of their own, always sharp and with smooth edges, while the scene below is drawn softer
  // on the move. Seated, they are drawn inside the scene, so that the bench hides their legs.
  const layer = personLayer(host);
  for (const s of [st.scene, layer.scene]) {
    // Only the person is lit; the same side as the light painted into the models.
    const sun = new THREE.DirectionalLight("#fff0d8", 2.6);
    sun.position.set(-0.5, 0.75, 0.45);
    s.add(new THREE.HemisphereLight("#dfeaf7", "#7d7a55", 2.1), sun);
  }

  const show = async (p: Loaded, file: Files) => {
    const mesh = new SplatMesh({ fileBytes: file.splat, fileName: p.stretch.splat });
    mesh.rotation.x = -Math.PI / 2; // data z up → three.js y up
    mesh.position.set(p.offset[0], p.offset[2], -p.offset[1]);
    st.scene.add(mesh);
    let extra: Extra | null = null;
    try {
      [extra] = await Promise.all([buildExtra(file), mesh.initialized]);
      signal.throwIfAborted();
    } catch (err) {
      st.scene.remove(mesh);
      mesh.dispose();
      extra?.dispose();
      throw err;
    }
    extra.models.position.copy(mesh.position);
    st.scene.add(extra.models);
    if (extra.background) st.scene.background = extra.background;
    p.extra = extra;
    p.mesh = mesh;
    p.high = highWater(p.walk, p.offset);
    if (p.high) {
      p.high.visible = high;
      st.scene.add(p.high);
    }
    dirty = true;
    // The lighter version for moving is worked out in the background; until then the whole scene is drawn.
    void mesh.createLodSplats().then(
      () => {
        if (p.mesh !== mesh) return;
        mesh.enableLod = true;
        mesh.updateGenerator();
        dirty = true;
        if (import.meta.env.DEV) host.dataset.lod = "1";
      },
      () => undefined,
    );
  };
  const drop = (p: Loaded) => {
    p.busy?.abort();
    p.busy = null;
    if (!p.mesh) return;
    st.scene.remove(p.mesh);
    p.mesh.dispose();
    p.mesh = null;
    if (p.high) {
      st.scene.remove(p.high);
      p.high.geometry.dispose();
      p.high.material.dispose();
      p.high = null;
    }
    if (p.extra) {
      st.scene.remove(p.extra.models);
      if (st.scene.background === p.extra.background) st.scene.background = new THREE.Color(SKY);
      p.extra.dispose();
      p.extra = null;
    }
    dirty = true;
  };
  const near = (x: number, y: number) => {
    for (const p of parts) {
      const d = distanceTo(p, x, y);
      if (d > DROP_BEYOND_M) drop(p);
      else if (d < LOAD_WITHIN_M && !p.mesh && !p.busy && p.tries < 3) {
        const ac = new AbortController();
        p.busy = ac;
        p.tries++;
        fetchStretch(p.stretch, AbortSignal.any([signal, ac.signal]))
          .then((b) => (ac.signal.aborted ? undefined : show(p, b)))
          .catch(() => undefined)
          .finally(() => {
            if (p.busy === ac) p.busy = null;
          });
      }
    }
  };

  const shadow = blobShadow();
  const body = person;
  const effects = new Effects(st.scene, layer.scene);
  const sound = new Sound(false);
  const free = () => {
    for (const p of parts) drop(p);
    body.dispose();
    effects.dispose();
    sound.dispose();
    shadow.geometry.dispose();
    shadow.material.map?.dispose();
    shadow.material.dispose();
    spark.dispose();
    layer.dispose();
    st.dispose();
  };
  try {
    await show(parts[0], files);
  } catch (err) {
    free();
    throw err;
  }
  layer.scene.add(body.root, shadow);

  // Metres from the head back to the first real model (roof, post, bridge deck), less a little air.
  const ray = new THREE.Raycaster();
  const roomToModels = (x: number, y: number, z: number, yaw: number, pitch: number) => {
    ray.ray.origin.set(x, z, -y);
    ray.ray.direction.set(-Math.cos(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
    ray.far = BEHIND_M + 0.25;
    const hit = ray.intersectObjects(parts.flatMap((q) => (q.extra ? [q.extra.models] : [])), true)[0];
    return hit ? Math.max(0.2, hit.distance - 0.25) : Infinity;
  };

  const look = new Look(0.085, calm ? 0 : 0.14);
  let p: [number, number, number] = [...start];
  let vel: [number, number] = [0, 0];
  let speed = 0;
  const me = new Body(ground, roams, p);
  let ask = false; // a jump asked for since the last frame
  let dive = false;
  let air = 0;
  let sled = 0;
  let dip = 0; // the knees give when landing
  let vDip = 0;
  let wetness = 0;
  let foot = 0;
  let leave = 0; // metres since the last wave behind the swimmer
  let tick = 0;
  let swim = 0; // 0 on the feet, 1 swimming
  let face = 0;
  let floor = 0;
  let vFloor = 0;
  const sitting = new Sitting();
  let view: View = "first";
  let back = 0; // 0 = in the eyes, 1 = behind the person
  let vBack = 0;
  let room = BEHIND_M;
  let bobOn = !calm;
  let bob = 0;
  let stick: [number, number] = [0, 0];
  let runBtn = false;
  let paused = false;
  let moved = false;
  let dragged = 0;
  let told = "";
  const held = new Set<string>();

  const put = (x: number, y: number, z: number, yaw: number) => {
    p = [x, y, z];
    vel = [0, 0];
    speed = 0;
    look.set(yaw, -0.08);
    face = yaw;
    floor = z;
    vFloor = 0;
    room = BEHIND_M;
    me.put(p);
    ask = false;
    sitting.stop();
    dirty = true;
  };
  const reset = () => put(start[0], start[1], ground.ground(start[0], start[1]) ?? start[2], w.start.look);
  const goTo = (at: [number, number], yaw: number) => {
    const z = ground.ground(at[0], at[1]);
    if (z !== null) put(at[0], at[1], z, yaw);
  };
  reset();
  const toggleSeat = () => {
    if (sitting.pose === "sit") sitting.rise();
    else if (sitting.pose === "free") {
      const seat = seatInReach(seats, p[0], p[1]);
      if (!seat) return;
      sitting.start(seat, p[0], p[1], face);
      vel = [0, 0];
      look.aim(seat.look, -0.12);
    }
    dirty = true;
  };
  const down = new THREE.Raycaster();
  down.ray.direction.set(0, -1, 0);
  down.far = 0.6;
  /** What the foot steps on: a real model (boards, gravel), else the ground of the scene. */
  const floorHere = (): Floor => {
    if (me.depth > 0.05) return "water";
    down.ray.origin.set(p[0], p[2] + 0.3, -p[1]);
    const hit = down.intersectObjects(parts.flatMap((q) => (q.extra ? [q.extra.models] : [])), true)[0];
    return (hit?.object.userData.floor as Floor | undefined) ?? "grass";
  };
  const toggleView = () => {
    view = view === "first" ? "third" : "first";
    dirty = true;
  };

  const keyDown = (e: KeyboardEvent) => {
    if (paused || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    if (e.code === "KeyE" && !e.repeat) toggleSeat();
    if (e.code === "KeyV" && !e.repeat) toggleView();
    sound.wake();
    if (e.code === "KeyC") held.add("KeyC");
    if (e.code === "Space" && !(e.target as HTMLElement | null)?.closest?.("button, a")) {
      e.preventDefault();
      if (!e.repeat) ask = true;
    }
    if (e.key === "Shift") held.add("Shift");
    else shift(e);
    if (!KEYS[e.code]) return;
    e.preventDefault();
    held.add(e.code);
  };
  const keyUp = (e: KeyboardEvent) => held.delete(e.key === "Shift" ? "Shift" : e.code);
  const release = () => held.clear();
  const wake = () => sound.wake();
  window.addEventListener("pointerdown", wake);
  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("blur", release);
  // While a menu of the browser is open, or the page is hidden, the end of a key press never arrives here.
  const hidden = () => document.hidden && release();
  const noMenu = (e: Event) => e.preventDefault();
  window.addEventListener("contextmenu", release);
  document.addEventListener("visibilitychange", hidden);
  st.canvas.addEventListener("contextmenu", noMenu);
  // The same for Shift alone: every later event says whether it is still down.
  const shift = (e: PointerEvent | KeyboardEvent) => {
    if (!e.shiftKey) held.delete("Shift");
  };
  window.addEventListener("pointermove", shift);
  dragLook(st.canvas, {
    move: (dx, dy, now) => {
      const k = 2.9 / Math.max(520, Math.min(900, st.height));
      look.drag(dx * k, dy * k * 0.85, now);
      dragged = now;
    },
    end: (now) => look.release(now),
  });

  // A new frame starts only when the graphics card has finished the one before the last: without this, frames pile
  // up and come out in bursts, which feels like stutter even at a high average.
  const gl = st.renderer.getContext() as WebGL2RenderingContext;
  const flying: WebGLSync[] = [];
  const cardBusy = () => {
    while (flying.length && gl.getSyncParameter(flying[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(flying.shift() as WebGLSync);
    return flying.length > 1;
  };
  let last = performance.now();
  let lastMove = -1e9;
  let lastDraw = 0;
  let lastNear = 0;
  let slow = 0;
  let wasMoving = false;
  let headUnder = false;
  st.renderer.setAnimationLoop(() => {
    const now = performance.now();
    const gap = now - last;
    if (cardBusy() && gap < 250) return;
    last = now;
    const dt = clamp(gap / 1000, 0, 0.1);

    // Input → wanted speed; the real speed follows it, faster when starting than when rolling out.
    let f = 0;
    let r = 0;
    if (!sitting.seat && !paused) {
      [f, r] = stick;
      for (const k of held) {
        const m = KEYS[k];
        if (!m) continue;
        f += m[0];
        r += m[1];
      }
    }
    f = clamp(f, -1, 1);
    r = clamp(r, -1, 1);
    const running = runBtn || held.has("Shift");
    const want = moveSpeed(look.yaw, f, r, running ? RUN_SPEED : WALK_SPEED);
    const pull = ease(f || r ? 7 : 14, dt);
    vel = [vel[0] + (want[0] - vel[0]) * pull, vel[1] + (want[1] - vel[1]) * pull];
    if (!f && !r && Math.hypot(...vel) < 0.03) vel = [0, 0];
    const was = p;
    const led = sitting.step(dt);
    if (led) {
      p = [led.x, led.y, ground.ground(led.x, led.y) ?? p[2]];
      face = led.face;
      me.put(p);
    } else {
      if (ask && (f || r) && !vel[0] && !vel[1]) vel = want;
      const jumps = ask && !paused;
      const events = me.step({ vx: vel[0], vy: vel[1], jump: jumps, dive: dive || held.has("KeyC") }, dt);
      p = me.p;
      const at = ground.level?.(p[0], p[1]) ?? null;
      for (const e of events) {
        if (e.kind === "splash" && at !== null) {
          effects.splash(p[0], p[1], at, e.power);
          sound.splash(e.power);
          if (e.power > 2) vDip -= Math.min(2.4, e.power * 0.3);
        } else if (e.kind === "land") {
          const on = floorHere();
          sound.land(on, e.power);
          if (e.power > 1.5) effects.dust(p[0], p[1], p[2], e.power * (on === "wood" ? 0.35 : 0.8), on === "grass");
          if (e.power > 1.5) vDip -= Math.min(2.4, e.power * 0.28);
        } else if (e.kind === "slide") sound.slide();
      }
    }
    ask = false;
    const wet = !led && me.depth > 0.05;
    const aloft = me.airborne;
    swim += ((!led && me.motion === "swim" ? 1 : 0) - swim) * ease(5, dt);
    if (swim < 0.002) swim = 0;
    air += ((aloft ? 1 : 0) - air) * ease(14, dt);
    sled += ((!led && me.motion === "slide" ? 1 : 0) - sled) * ease(9, dt);
    if (air < 0.002) air = 0;
    if (sled < 0.002) sled = 0;
    [dip, vDip] = damp(dip, vDip, 0, 0.22, dt);
    const water = wet || swim ? ground.level?.(p[0], p[1]) ?? null : null;
    tick += dt;
    const gone = dt ? Math.hypot(p[0] - was[0], p[1] - was[1]) / dt : 0;
    speed += (gone - speed) * ease(14, dt);
    if (gone < 0.01 && speed < 0.02) speed = 0;
    if (gone > 0.05 && !led) {
      face += turnTo(face, Math.atan2(p[1] - was[1], p[0] - was[0])) * ease(9, dt);
      // With both hands busy walking, the camera comes round behind the person by itself.
      if (view === "third" && f > 0 && now - dragged > 900) look.drag(turnTo(look.yaw, face) * ease(1.1, dt), 0, 0);
      if (!moved) {
        moved = true;
        ev.onMoved?.();
      }
    }

    look.step(dt);
    if (aloft) [floor, vFloor] = [p[2], me.vz];
    else [floor, vFloor] = damp(floor, vFloor, p[2], 0.16, dt);
    [back, vBack] = damp(back, vBack, view === "third" ? 1 : 0, 0.32, dt);
    const seat = sitting.seat;
    const s = sitting.part;

    // The feet stay in front of the seat; the clips move the hips back. The eyes go with them.
    const bx = p[0] - (seat ? Math.cos(seat.look) * FRONT_M * s : 0);
    const by = p[1] - (seat ? Math.sin(seat.look) * FRONT_M * s : 0);
    // Seats are not all as high as the one in the clips.
    const bz = floor + (seat ? (seat.pos[2] - floor - SEAT_M) * s : 0);
    body.root.position.set(p[0], bz + swim * (body.float - me.under) - sled * SLIDE_DROP_M, -p[1]);
    body.root.rotation.y = face + Math.PI / 2;
    body.update(dt, { speed, pose: sitting.pose, t: sitting.t, sit: s, swim, climb: !led && me.motion === "climb", air, slide: sled });
    // Steps, waves behind the swimmer, drops from wet clothes, dust while sliding.
    const on = Math.floor(body.step / Math.PI);
    if (on !== foot) {
      foot = on;
      if (!led && !aloft && !sled && !swim && speed > 0.3) {
        const under_ = floorHere();
        sound.step(under_, speed > WALK_SPEED * 1.3);
        if (water !== null) effects.splash(p[0], p[1], water, 0.25 + speed * 0.12);
        else if (wetness > 0.15 && roams) effects.print(p[0] - Math.sin(face) * 0.09 * (on % 2 ? 1 : -1), p[1] + Math.cos(face) * 0.09 * (on % 2 ? 1 : -1), p[2], face, wetness);
      }
    }
    if (water !== null && swim > 0.5 && (leave += gone * dt + dt * 0.12) > 0.55) {
      leave = 0;
      effects.ring(p[0], p[1], water, 0.55, 0.35);
      if (speed > 0.3) sound.stroke();
    }
    wetness = water !== null ? Math.min(1, wetness + dt * (swim ? 2 : 0.6)) : Math.max(0, wetness - dt / 28);
    body.wet(wetness);
    if (water === null && wetness > 0.45 && Math.random() < dt * 22 * wetness) effects.drip(bx, by, bz + 0.5 + Math.random() * 0.7);
    if (sled > 0.5 && Math.random() < dt * 30) effects.dust(p[0], p[1], p[2], 1, true);
    effects.update(dt, st.height * 0.9);
    for (const q of parts) if (q.high) q.high.material.uniforms.t.value = tick;
    sound.air(dt, water !== null ? 1 : ground.level ? 0.35 : 0, headUnder);
    const seen = back > 0.35 && room > 0.55; // with the camera this close, the head would fill the view
    body.root.visible = seen;
    const home_ = seat && sitting.pose !== "approach" ? st.scene : layer.scene;
    if (body.root.parent !== home_) home_.add(body.root, shadow);
    shadow.position.set(bx, bz + 0.03, -by);
    shadow.material.opacity = water === null ? (1 - s * 0.6) * (1 - air) : 0;

    const gait = clamp(speed / WALK_SPEED, 0, 1.7);
    bob += ((bobOn ? gait : 0) - bob) * ease(8, dt);
    const eye = (seat ? w.eyeHeight + (SEAT_M + seat.eye - w.eyeHeight) * s : w.eyeHeight) + Math.abs(Math.sin(body.step)) * 0.032 * bob * (1 - back) - swim * (w.eyeHeight - SWIM_M - 0.22 + me.under) - sled * 0.75 + dip;
    const free_ = roomBehind(ground, bx, by, look.yaw, BEHIND_M, 1.15);
    const open = seat ? Math.max(free_, 1.9) : free_;
    const wide = back > 0.01 ? Math.min(open, roomToModels(bx, by, bz + eye + 0.1, look.yaw, look.pitch)) : open;
    room += (wide - room) * ease(wide < room ? 14 : 3, dt);
    const away = back * room;
    const cx = bx - Math.cos(look.yaw) * Math.cos(look.pitch) * away;
    const cy = by - Math.sin(look.yaw) * Math.cos(look.pitch) * away;
    let cz = bz + eye + back * (0.12 - s * 0.05) - Math.sin(look.pitch) * away;
    if (back > 0.01) cz = Math.max(cz, Math.max((ground.ground(cx, cy) ?? bz) + 0.35, (me.under > 0.3 ? -Infinity : ground.level?.(cx, cy) ?? -Infinity) + 0.2));
    headUnder = water !== null && cz < water;
    aimCamera(st.camera, cx, cy, cz, look.yaw, look.pitch - back * 0.06);

    const say = `${sitting.pose === "sit" || (!seat && Boolean(seatInReach(seats, p[0], p[1])))}|${Boolean(seat)}|${view}|${running}|${me.motion === "swim"}|${headUnder}`;
    if (say !== told) {
      told = say;
      const [n, sd, , rn, sw, un] = say.split("|");
      ev.onState?.({ near: n === "true", seated: sd === "true", view, running: rn === "true", swimming: sw === "true", under: un === "true", hasHigh: parts.some((q) => q.walk.water?.high !== undefined) });
    }
    ev.onPose?.({ x: bx, y: by, yaw: look.yaw });
    if (now - lastNear > 700) {
      lastNear = now;
      if (parts.length > 1) near(p[0], p[1]);
    }

    // Soft while the view moves, sharp again once it rests; nothing is drawn when nothing changed.
    const moving = Boolean(look.moving || speed > 0 || (seat && sitting.pose !== "sit") || Math.abs(vBack) > 0.02 || Math.abs(vFloor) > 0.01 || (swim > 0.01 && swim < 0.99) || aloft || sled > 0.02 || Math.abs(vDip) + Math.abs(dip) > 0.004 || effects.inScene || me.under > 0.01 || Math.abs(wide - room) * back > 0.02);
    if (moving) {
      lastMove = now;
      spark.lodSplatCount = splats.moving;
      st.setRatio(sharp.ratio);
      if (wasMoving && gap < 1000 && sharp.sample(gap)) st.setRatio(sharp.ratio);
      if (sharp.mean > 90 && gap < 1000) {
        if (++slow === 90) ev.onSlow?.();
      } else slow = 0;
    } else if (now - lastMove > SHARP_AFTER_MS && st.ratio !== full) {
      st.setRatio(full);
      dirty = true;
    }
    if (!moving && now - lastMove > DETAIL_AFTER_MS && spark.lodSplatCount !== splats.still) {
      spark.lodSplatCount = splats.still;
      dirty = true;
    }
    wasMoving = moving;
    const breathing = effects.inLayer || (body.root.visible && now - lastDraw > REST_FRAME_MS);
    const flows = Boolean(flow) && !calm && !paused && now - lastDraw > FLOW_FRAME_MS * (small ? 1.8 : 1);
    if (moving || dirty || breathing || flows || now - lastMove < SHARP_AFTER_MS) {
      // A breath only moves the person, who has their own layer unless seated.
      if (moving || dirty || flows || now - lastMove < SHARP_AFTER_MS || body.root.parent === st.scene) {
        flow?.tick(now / 1000, st.camera);
        st.renderer.render(st.scene, st.camera);
      }
      dirty = false;
      lastDraw = now;
      layer.draw(st.camera, st.width, st.height, (body.root.parent === layer.scene && seen) || effects.inLayer, water);
      const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (mark) flying.push(mark);
      gl.flush();
      if (import.meta.env.DEV) (window as unknown as { drawn?: number[] }).drawn?.push(now);
    }
    if (import.meta.env.DEV) host.dataset.walk = JSON.stringify({ x: p[0], y: p[1], z: p[2], yaw: look.yaw, seat: seat?.id ?? null, pose: sitting.pose, sit: s, view, speed, medium: me.motion, sound: sound.state, played: sound.played, depth: me.depth, under: me.under, headUnder, wetness, high, swim, room, ratio: st.ratio, ms: sharp.mean, active: spark.activeSplats });
  });

  return {
    setStick: (f, r) => {
      stick = [f, r];
    },
    setRunning: (on) => {
      runBtn = on;
    },
    setBob: (on) => {
      bobOn = on;
    },
    toggleSeat,
    jump: () => {
      ask = true;
    },
    setDive: (on) => {
      dive = on;
    },
    setHighWater: (on) => {
      high = on;
      for (const q of parts) if (q.high) q.high.visible = on;
      dirty = true;
    },
    setSound: (on) => sound.set(on),
    toggleView,
    reset,
    goTo,
    setPaused: (v) => {
      paused = v;
      held.clear();
      stick = [0, 0];
      dive = ask = false;
    },
    dispose: () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", release);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("contextmenu", release);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pointermove", shift);
      free();
    },
  };
}
