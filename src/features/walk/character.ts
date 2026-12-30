// The person people see in third person. character.glb when there is one, else a plain grey figure.
// Both face +z of the model, stand on y = 0, and take the same input every frame.
import * as THREE from "three";
import { clamp, ease } from "./motion";
import { FRONT_M, type Pose } from "./sitting";
import { SWIM_M, SWIM_SPEED } from "./terrain";
import { WALK_SPEED } from "./walkGrid";

export interface Gait {
  /** Real speed over the ground, m/s. */
  speed: number;
  pose: Pose;
  /** Seconds in this pose. */
  t: number;
  /** 0 standing, 1 on the seat. */
  sit: number;
  /** 0 on the feet, 1 swimming. */
  swim: number;
  climb: boolean;
  /** 0 to 1: in the air, and sliding on the seat of the trousers. */
  air: number;
  slide: number;
}
export interface Character {
  root: THREE.Object3D;
  update: (dt: number, g: Gait) => void;
  /** Phase of the step, radians, for the head bob. */
  readonly step: number;
  /** Metres to add to the height of the feet while swimming, so that the body lies right in the water. */
  readonly float: number;
  /** 0 dry, 1 soaked: cloth and skin get darker. */
  wet: (k: number) => void;
  dispose: () => void;
}

/** Speed at which the feet of the clips do not slide, and metres per cycle (two steps). */
const WALK = { speed: 1.4, cycle: 1.496 };
const RUN = { speed: 3.07, cycle: 2.357 };

/** Shares of idle, walk and run; they always add up to 1. */
export function weights(speed: number) {
  const go = clamp(speed / (WALK_SPEED * 0.6), 0, 1);
  const run = clamp((speed - WALK_SPEED * 1.1) / (RUN.speed - WALK_SPEED * 1.1), 0, 1);
  return { idle: 1 - go, walk: go * (1 - run), run: go * run };
}
/** Cycles a second. Pure walk or run: clip speed × (speed / clip speed), so the feet stay where they step. */
export function cadence(speed: number) {
  const { run } = weights(speed);
  return speed / (WALK.cycle + (RUN.cycle - WALK.cycle) * run);
}

/** Metres the hips of the sitting clip are lowered while sliding. */
export const SLIDE_DROP_M = 0.36;

function soak(root: THREE.Object3D) {
  const dry = new Map<THREE.MeshStandardMaterial, THREE.Color>();
  root.traverse((o) => {
    for (const m of [(o as THREE.Mesh).material ?? []].flat()) if (m instanceof THREE.MeshStandardMaterial) dry.set(m, m.color.clone());
  });
  return (k: number) => dry.forEach((c, m) => m.color.copy(c).multiplyScalar(1 - 0.42 * k));
}

function free(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const x of m.material ? [m.material].flat() : []) {
      for (const v of Object.values(x)) if (v instanceof THREE.Texture) v.dispose();
      x.dispose();
    }
  });
}

export function plainFigure(): Character {
  const skin = new THREE.MeshStandardMaterial({ color: "#d9dcd8", roughness: 0.85 });
  const cloth = new THREE.MeshStandardMaterial({ color: "#3f5f58", roughness: 0.9 });
  const dark = new THREE.MeshStandardMaterial({ color: "#2b333c", roughness: 0.9 });
  const bone = (parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const limb = (parent: THREE.Object3D, r: number, len: number, m: THREE.Material) => {
    const c = new THREE.Mesh(new THREE.CapsuleGeometry(r, len - r, 6, 14), m);
    c.position.y = -len / 2;
    parent.add(c);
  };
  const root = new THREE.Group();
  const hips = bone(root, 0, 0.9);
  const spine = bone(hips, 0, 0.04);
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.135, 0.3, 8, 18), cloth);
  chest.scale.set(1.2, 1, 0.76);
  chest.position.y = 0.26;
  const seat = new THREE.Mesh(new THREE.SphereGeometry(0.145, 18, 12), dark);
  seat.scale.set(1.08, 0.8, 0.86);
  const neck = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.08, 4, 10), skin);
  neck.position.y = 0.55;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 22, 16), skin);
  head.scale.set(0.88, 1.16, 1);
  head.position.set(0, 0.695, 0.015);
  spine.add(chest, neck, head);
  hips.add(seat);
  const leg = (x: number) => {
    const thigh = bone(hips, x, 0);
    limb(thigh, 0.072, 0.44, dark);
    const knee = bone(thigh, 0, -0.42);
    limb(knee, 0.052, 0.43, dark);
    const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.043, 0.15, 4, 10), skin);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(0, -0.435, 0.055);
    knee.add(foot);
    return { thigh, knee };
  };
  const arm = (x: number) => {
    const shoulder = bone(spine, x, 0.45);
    shoulder.rotation.z = Math.sign(x) * 0.1;
    limb(shoulder, 0.047, 0.29, cloth);
    const elbow = bone(shoulder, 0, -0.28);
    limb(elbow, 0.035, 0.29, skin);
    return { shoulder, elbow };
  };
  const legs = [leg(0.085), leg(-0.085)];
  const arms = [arm(0.178), arm(-0.178)];
  let step = 0;
  let clock = 0;
  return {
    root,
    wet: soak(root),
    float: UPRIGHT_M,
    get step() {
      return step;
    },
    update(dt, g) {
      clock += dt;
      step += cadence(g.speed) * dt * Math.PI * 2;
      const u = weights(g.speed);
      const on = (1 - g.sit) * (1 - g.slide);
      const w = { idle: u.idle * on * (1 - g.air), walk: u.walk * on * (1 - g.air), run: (u.run * (1 - g.air) + 0.6 * g.air) * on, sit: Math.max(g.sit, g.slide) };
      legs.forEach((l, i) => {
        const a = step + i * Math.PI;
        const lift = Math.max(0, Math.cos(a));
        l.thigh.rotation.x = -(w.walk * 0.42 * Math.sin(a) + w.run * (0.2 + 0.75 * Math.sin(a)) + w.sit * 1.48);
        l.knee.rotation.x = w.idle * 0.03 + w.walk * (0.08 + 0.75 * lift) + w.run * (0.3 + 1.25 * lift) + w.sit * 1.48;
      });
      arms.forEach((m, i) => {
        const a = step + (1 - i) * Math.PI;
        m.shoulder.rotation.x = -(w.walk * 0.34 * Math.sin(a) + w.run * 0.65 * Math.sin(a) + w.sit * 0.55);
        m.elbow.rotation.x = -(w.idle * 0.12 + w.walk * 0.3 + w.run * 1.45 + w.sit * 0.75);
      });
      const dip = Math.abs(Math.sin(step));
      hips.position.y = 0.9 - w.walk * 0.035 * dip - w.run * (0.03 + 0.05 * dip) - w.sit * 0.31;
      hips.position.z = -w.sit * FRONT_M; // like the clips: the feet stay, the hips go back
      // Going down or up, the body leans over the knees.
      spine.rotation.x = w.walk * 0.04 + w.run * 0.2 + Math.sin(Math.PI * g.sit) * 0.55 - (g.sit === 1 ? 0.04 : 0);
      spine.scale.y = 1 + Math.sin(clock * 1.7) * 0.006 * (w.idle + w.sit);
    },
    dispose: () => free(root),
  };
}

/** Without a clip for swimming people move upright through the water, head and shoulders above it. */
const UPRIGHT_M = -0.55;
/** Not in every file: without them the clips for walking do the work. */
const EXTRA = ["swim", "tread", "climb"] as const;
type More = (typeof EXTRA)[number];
const CLIPS = ["idle", "walk", "run", "sit_down", "sit_idle", "stand_up"] as const;
type Clip = (typeof CLIPS)[number];

export async function loadCharacter(file: ArrayBuffer): Promise<Character> {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const gltf = await new GLTFLoader().parseAsync(file, "");
  const root = new THREE.Group();
  root.add(gltf.scene);
  root.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    o.frustumCulled = false; // the box of the standing figure does not follow the clips
  });
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const act = {} as Record<Clip, THREE.AnimationAction>;
  for (const name of CLIPS) {
    const clip = THREE.AnimationClip.findByName(gltf.animations, name);
    if (!clip) throw new Error(`character clip ${name} is missing`);
    // sit_idle and stand_up start with the hips on the origin, sit_down ends with them behind it. Moved back here
    // once, all clips share the spot of the feet, and blending from one to the next does not make the body slide.
    if (name === "sit_idle" || name === "stand_up") moveHips(gltf.scene, clip, -FRONT_M);
    act[name] = mixer.clipAction(clip);
    act[name].play().setEffectiveWeight(name === "idle" ? 1 : 0);
    if (name !== "idle" && name !== "sit_idle") act[name].timeScale = 0; // placed by hand below
  }
  const more: Partial<Record<More, THREE.AnimationAction>> = {};
  const moreNow: Record<More, number> = { swim: 0, tread: 0, climb: 0 };
  for (const name of EXTRA) {
    const clip = THREE.AnimationClip.findByName(gltf.animations, name);
    if (clip) (more[name] = mixer.clipAction(clip)).play().setEffectiveWeight(0);
  }
  const long = (c: Clip) => act[c].getClip().duration;
  const lead = { walk: stride(gltf.scene, mixer, act, "walk"), run: stride(gltf.scene, mixer, act, "run") };
  const now = Object.fromEntries(CLIPS.map((c) => [c, c === "idle" ? 1 : 0])) as Record<Clip, number>;
  let step = 0;
  let lying = 0;
  return {
    root,
    wet: soak(root),
    get float() {
      return UPRIGHT_M + (SWIM_M - UPRIGHT_M) * lying; // the hips of the clip lie on the surface
    },
    get step() {
      return step;
    },
    update(dt, g) {
      step += cadence(g.speed) * dt * Math.PI * 2;
      const walking = g.pose === "free" || g.pose === "approach";
      const u = weights(g.speed);
      const want: Record<Clip, number> = {
        idle: walking ? u.idle * (1 - g.air) : 0, walk: walking ? u.walk * (1 - g.air) : 0, run: walking ? u.run * (1 - g.air) + g.air : 0,
        sit_down: g.pose === "down" ? 1 : 0, sit_idle: g.pose === "sit" ? 1 : g.slide, stand_up: g.pose === "up" ? 1 : 0,
      };
      const k = ease(walking && now.stand_up < 0.02 ? 12 : 8, dt);
      const stroke = clamp(g.speed / (SWIM_SPEED * 0.5), 0, 1);
      const extra: Record<More, number> = { swim: g.swim * stroke, tread: g.swim * (1 - stroke), climb: g.climb && !g.swim && g.speed > 0.03 ? 1 : 0 };
      let rest = 1 - (walking ? g.slide : 0);
      for (const c of EXTRA) {
        if (!more[c]) extra[c] = 0;
        rest -= extra[c];
      }
      let sum = 0;
      for (const c of CLIPS) sum += now[c] += (want[c] * (c === "sit_idle" ? 1 : Math.max(0, rest)) - now[c]) * k;
      for (const c of EXTRA) sum += moreNow[c] += (extra[c] - moreNow[c]) * k;
      sum = Math.max(sum, 0.001);
      for (const c of EXTRA) more[c]?.setEffectiveWeight(moreNow[c] / sum);
      if (more.climb) more.climb.timeScale = clamp(g.speed / 0.4, 0.3, 1.5);
      lying = moreNow.swim / sum;
      for (const c of CLIPS) act[c].setEffectiveWeight(now[c] / sum);
      // Same foot forward in both clips at the same moment, so a blend of the two is still a step.
      const turn = step / (Math.PI * 2);
      for (const c of ["walk", "run"] as const) act[c].time = ((((turn + lead[c]) % 1) + 1) % 1) * long(c);
      if (g.pose === "down") act.sit_down.time = Math.min(g.t, long("sit_down") - 0.001);
      if (g.pose === "up") act.stand_up.time = Math.min(g.t, long("stand_up") - 0.001);
      mixer.update(dt);
    },
    dispose: () => {
      mixer.stopAllAction();
      free(root);
    },
  };
}

/** Shift the hips of a clip along the way the figure faces (+z), in metres. */
function moveHips(scene: THREE.Object3D, clip: THREE.AnimationClip, by: number) {
  const track = clip.tracks.find((t) => t.name.endsWith("Pelvis.position"));
  const hips = track && scene.getObjectByName(track.name.slice(0, -".position".length));
  if (!track || !hips?.parent) throw new Error("character has no hips");
  const inv = hips.parent.matrixWorld.clone().invert();
  const d = new THREE.Vector3(0, 0, by).applyMatrix4(inv).sub(new THREE.Vector3().applyMatrix4(inv));
  for (let i = 0; i < track.values.length; i += 3) {
    track.values[i] += d.x;
    track.values[i + 1] += d.y;
    track.values[i + 2] += d.z;
  }
}

/** Part of the cycle at which the left foot is furthest in front. */
function stride(scene: THREE.Object3D, mixer: THREE.AnimationMixer, act: Record<Clip, THREE.AnimationAction>, name: "walk" | "run"): number {
  const foot = scene.getObjectByName("Bip01_L_Foot");
  if (!foot) return 0;
  const v = new THREE.Vector3();
  let best = 0;
  let far = -Infinity;
  for (const c of CLIPS) act[c].setEffectiveWeight(c === name ? 1 : 0);
  for (let i = 0; i < 24; i++) {
    act[name].time = (i / 24) * act[name].getClip().duration;
    mixer.update(0);
    scene.updateMatrixWorld(true);
    const z = foot.getWorldPosition(v).z;
    if (z > far) {
      far = z;
      best = i / 24;
    }
  }
  return best;
}

/** Soft dark spot under the feet. */
export function blobShadow(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (g) {
    const r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    r.addColorStop(0, "rgba(0,0,0,.62)");
    r.addColorStop(0.45, "rgba(0,0,0,.34)");
    r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.95), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 10; // after the splats
  return m;
}
