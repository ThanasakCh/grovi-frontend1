// "ชม 360°": still pictures at fixed points, arrows on the ground to the next ones, a short cross-fade in between.
import * as THREE from "three";
import { Look, turnTo } from "./motion";
import { aimCamera, dragLook, stage, typing, type Pose } from "./stage";
import { linkAhead, linksOf, type TourData, type TourLink, type TourPoint } from "./tour";

export interface TourEvents {
  onPoint?: (p: TourPoint, links: TourLink[]) => void;
  /** True while the next picture is still on its way. */
  onWait?: (waiting: boolean) => void;
  onMiss?: () => void;
  /** Whether an arrow is on screen; people who see none need a way to find one. */
  onArrow?: (seen: boolean) => void;
  onPose?: (p: Pose) => void;
  onLost?: () => void;
}
export interface TourHandle {
  /** Along a link, or to any other point of the tour. */
  go: (id: string) => void;
  /** Turn to the closest arrow. */
  findArrow: () => void;
  /** The page draws the arrow buttons; the tour keeps them on the arrows. */
  place: (id: string, el: HTMLElement | null) => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

const FADE_S = 0.55;
const KEEP = 4;
const EYE = 1.62;
const EYE_SEATED = 1.17;

const VERT = "varying vec2 p; void main(){ p = position.xy; gl_Position = vec4(position.xy, 0.9999, 1.0); }";
// Both pictures are looked up by direction. While fading, the old one comes closer and the new one arrives.
const FRAG = `precision highp float;
varying vec2 p;
uniform sampler2D a, b;
uniform float northA, northB, t, push;
uniform vec3 go;
uniform vec2 half_;
uniform mat3 view;
const float PI = 3.141592653589793;
vec3 look(sampler2D s, vec3 d, float north) {
  float h = atan(-d.z, d.x);
  return texture2D(s, vec2(fract(0.5 + (north - h) / (2.0 * PI)), 0.5 + asin(clamp(d.y, -1.0, 1.0)) / PI)).rgb;
}
void main() {
  vec3 d = normalize(view * vec3(p * half_, -1.0));
  vec3 c = look(b, normalize(d - go * push * (1.0 - t)), northB);
  if (t < 1.0) c = mix(look(a, normalize(d + go * push * t), northA), c, smoothstep(0.0, 1.0, t));
  gl_FragColor = vec4(c, 1.0);
}`;

function arrowShape() {
  const s = new THREE.Shape();
  // A chevron lying on the ground, tip towards +x.
  for (const [i, [x, y]] of ([[0.34, 0], [-0.06, 0.4], [-0.24, 0.24], [0, 0], [-0.24, -0.24], [-0.06, -0.4]] as const).entries()) i ? s.lineTo(x, y) : s.moveTo(x, y);
  return new THREE.ShapeGeometry(s);
}

export async function openTour(host: HTMLElement, base: string, tour: TourData, signal: AbortSignal, ev: TourEvents): Promise<TourHandle> {
  const calm = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const files = new Map<string, Promise<THREE.Texture>>();
  const picture = (file: string) => {
    const had = files.get(file);
    if (had) {
      files.delete(file);
      files.set(file, had);
      return had;
    }
    const p = new Promise<THREE.Texture>((ok, no) => {
      new THREE.TextureLoader().load(
        `${base}/${file}`,
        (x) => {
          x.colorSpace = THREE.NoColorSpace; // shown as it is
          x.generateMipmaps = false;
          x.minFilter = THREE.LinearFilter;
          x.wrapS = THREE.RepeatWrapping;
          ok(x);
        },
        undefined,
        no,
      );
    });
    files.set(file, p);
    p.catch(() => files.delete(file));
    return p;
  };
  const trim = (keep: string[]) => {
    for (const [f, p] of files) {
      if (files.size <= KEEP) break;
      if (keep.includes(f)) continue;
      files.delete(f);
      void p.then((x) => x.dispose(), () => undefined);
    }
  };

  let here = tour.points[0];
  const first = await picture(here.file);
  signal.throwIfAborted();

  let ask = () => undefined as void;
  const st = stage(host, 72, Math.min(window.devicePixelRatio || 1, 2), { onLost: ev.onLost, onSize: () => ask() });
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { a: { value: first }, b: { value: first }, northA: { value: here.north }, northB: { value: here.north }, t: { value: 1 }, push: { value: calm ? 0 : 0.32 }, go: { value: new THREE.Vector3() }, half_: { value: new THREE.Vector2() }, view: { value: new THREE.Matrix3() } },
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  quad.renderOrder = -1;
  st.scene.add(quad);
  const shape = arrowShape();
  const white = new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.96, depthTest: false, toneMapped: false });
  const edge = new THREE.MeshBasicMaterial({ color: "#0b1326", transparent: true, opacity: 0.5, depthTest: false, toneMapped: false });
  const arrows = new THREE.Group();
  st.scene.add(arrows);

  let links: TourLink[] = [];
  const spots = new Map<string, THREE.Vector3>();
  const buttons = new Map<string, HTMLElement>();
  const layArrows = () => {
    arrows.clear();
    spots.clear();
    links = linksOf(tour, here);
    for (const l of links) {
      const g = new THREE.Group();
      const back = new THREE.Mesh(shape, edge);
      back.scale.setScalar(1.18);
      back.renderOrder = 1;
      const front = new THREE.Mesh(shape, white);
      front.renderOrder = 2;
      g.add(back, front);
      g.position.set(Math.cos(l.heading) * l.reach, here.seat ? -EYE_SEATED : -EYE, -Math.sin(l.heading) * l.reach);
      g.rotation.set(-Math.PI / 2, 0, l.heading);
      arrows.add(g);
      spots.set(l.to.id, g.position.clone());
    }
  };

  const look = new Look(0.09, calm ? 0 : 0.18, -1.35, 1.35);
  look.set(here.north, -0.06);
  let t = 1;
  let paused = false;
  let frame = 0;
  let last = 0;
  let over = false;
  let told: boolean | null = null;
  const v = new THREE.Vector3();

  const draw = (now: number) => {
    frame = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    look.step(dt);
    if (t < 1) {
      t = Math.min(1, t + dt / FADE_S);
      mat.uniforms.t.value = t;
      if (t === 1) mat.uniforms.a.value = mat.uniforms.b.value;
    }
    const c = st.camera;
    aimCamera(c, 0, 0, 0, look.yaw, look.pitch);
    c.updateMatrixWorld();
    const h = Math.tan(THREE.MathUtils.degToRad(c.fov) / 2);
    mat.uniforms.half_.value.set(h * c.aspect, h);
    mat.uniforms.view.value.setFromMatrix4(c.matrixWorld);
    arrows.visible = t === 1;
    st.renderer.render(st.scene, c);
    if (t === 1 && links.length) {
      const seen = [...spots.values()].some((s) => {
        v.copy(s).project(c);
        return v.z < 1 && Math.abs(v.x) < 0.92 && Math.abs(v.y) < 0.96;
      });
      if (seen !== told) ev.onArrow?.((told = seen));
    }
    for (const [id, el] of buttons) {
      const s = spots.get(id);
      if (!s) continue;
      v.copy(s).project(c);
      const seen = t === 1 && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      el.style.visibility = seen ? "visible" : "hidden";
      if (seen) el.style.transform = `translate(${((v.x + 1) / 2) * st.width}px, ${((1 - v.y) / 2) * st.height}px) translate(-50%, -50%)`;
    }
    ev.onPose?.({ x: here.pos[0], y: here.pos[1], yaw: look.yaw });
    if (import.meta.env.DEV) host.dataset.tour = JSON.stringify({ id: here.id, yaw: look.yaw, t });
    if (look.moving || t < 1) {
      last = now;
      ask();
    } else last = 0;
  };
  ask = () => {
    if (!frame && !over) frame = requestAnimationFrame(draw);
  };

  let turn = 0;
  const go = (id: string) => {
    const to = tour.points.find((q) => q.id === id);
    if (!to || to.id === here.id) return; // the latest choice wins, also in the middle of a fade
    const mine = ++turn;
    const late = window.setTimeout(() => ev.onWait?.(true), 250);
    picture(to.file).then(
      (tex) => {
        window.clearTimeout(late);
        if (over || mine !== turn) return;
        ev.onWait?.(false);
        const u = mat.uniforms;
        // To a neighbour people step forward and keep looking the same way; elsewhere the picture just changes.
        const step = here.links.includes(to.id);
        u.push.value = step && !calm ? 0.32 : 0;
        if (!step) look.set(to.north, -0.06);
        const way = Math.atan2(to.pos[1] - here.pos[1], to.pos[0] - here.pos[0]);
        u.a.value = u.b.value;
        u.northA.value = u.northB.value;
        u.b.value = tex;
        u.northB.value = to.north;
        u.go.value.set(Math.cos(way), 0, -Math.sin(way));
        t = u.t.value = 0;
        here = to;
        layArrows();
        ev.onPoint?.(here, links);
        const near = links.slice(0, 2).map((l) => l.to.file);
        trim([here.file, ...near]);
        for (const f of near) void picture(f).catch(() => undefined);
        ask();
      },
      () => {
        window.clearTimeout(late);
        if (over || mine !== turn) return;
        ev.onWait?.(false);
        ev.onMiss?.();
      },
    );
  };

  dragLook(st.canvas, {
    move: (dx, dy, now) => {
      const k = (THREE.MathUtils.degToRad(st.camera.fov) / st.height) * 1.15;
      look.drag(dx * k, dy * k, now);
      ask();
    },
    end: (now) => {
      look.release(now);
      ask();
    },
  });
  const key = (e: KeyboardEvent) => {
    if (paused || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    const side = { ArrowLeft: 1, KeyA: 1, ArrowRight: -1, KeyD: -1 }[e.code];
    const ahead = { ArrowUp: 0, KeyW: 0, ArrowDown: Math.PI, KeyS: Math.PI }[e.code];
    if (side) look.drag(side * 0.22, 0, 0);
    else if (ahead !== undefined) {
      const l = linkAhead(links, look.yaw + ahead);
      if (l && !e.repeat) go(l.to.id);
    } else return;
    e.preventDefault();
    ask();
  };
  window.addEventListener("keydown", key);

  layArrows();
  ev.onPoint?.(here, links);
  for (const l of links.slice(0, 2)) void picture(l.to.file).catch(() => undefined);
  ask();
  return {
    go,
    findArrow: () => {
      const near = [...links].sort((a, b) => Math.abs(turnTo(look.yaw, a.heading)) - Math.abs(turnTo(look.yaw, b.heading)))[0];
      if (near) look.aim(near.heading, -0.12);
      ask();
    },
    place: (id, el) => {
      if (el) buttons.set(id, el);
      else buttons.delete(id);
      ask();
    },
    setPaused: (x) => {
      paused = x;
    },
    dispose: () => {
      over = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", key);
      for (const p of files.values()) void p.then((x) => x.dispose(), () => undefined);
      shape.dispose();
      white.dispose();
      edge.dispose();
      quad.geometry.dispose();
      mat.dispose();
      st.dispose();
    },
  };
}

/** The tour of a folder; without tour.json, its one still picture. */
export function onePicture(file: string): TourData {
  return { points: [{ id: "still", name: "", file, pos: [0, 0, EYE], north: 0, links: [] }] };
}
