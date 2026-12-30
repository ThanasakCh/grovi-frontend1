// What water, dust and wet feet leave behind for a moment. Data axes in (x east, y north, z up), three.js inside.
import * as THREE from "three";
import type { WalkData } from "./walkGrid";
import { groundAt, waterAt } from "./walkGrid";

const MAX = 260;
const RINGS = 16;
const PRINTS = 28;
const PRINT_S = 22;
const WATER = new THREE.Color("#c9d2c4");
const SAND = new THREE.Color("#b09a78");
const LEAF = new THREE.Color("#6f7f3a");

interface Bit {
  v: [number, number, number];
  age: number;
  life: number;
  size: number;
  fall: number;
}
interface Mark {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  age: number;
  life: number;
  from: number;
  to: number;
  strength: number;
}

const spread = (n: number) => (Math.random() - 0.5) * 2 * n;

export class Effects {
  private bits: Bit[] = [];
  private next = 0;
  private points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private rings: Mark[] = [];
  private prints: Mark[] = [];
  private scene: THREE.Scene;
  private layer: THREE.Scene;

  /** `scene` is the place itself, `layer` the sharp picture over it in which the person is drawn. */
  constructor(scene: THREE.Scene, layer: THREE.Scene) {
    this.scene = scene;
    this.layer = layer;
    const g = new THREE.BufferGeometry();
    for (const [name, n] of [["position", 3], ["tint", 3], ["look", 2]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(MAX * n), n));
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { px: { value: 600 } },
        vertexShader: "attribute vec3 tint; attribute vec2 look; varying vec3 c; varying float a; uniform float px; void main(){ c=tint; a=look.y; vec4 p=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; gl_PointSize=min(look.x*px/max(.6,-p.z),px*.022); }",
        fragmentShader: "varying vec3 c; varying float a; void main(){ float d=length(gl_PointCoord-.5)*2.; float k=a*smoothstep(1.,.6,d); if(k<.01) discard; gl_FragColor=vec4(c,k); #include <colorspace_fragment>\n }".replace("#include", "\n#include"),
      }),
    );
    this.points.frustumCulled = false;
    this.points.visible = false;
    layer.add(this.points);
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mark = (frag: string, order: number): Mark => {
      const mesh = new THREE.Mesh(plane, new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { a: { value: 0 } },
        vertexShader: "varying vec2 q; void main(){ q=(uv-.5)*2.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
        fragmentShader: `uniform float a; varying vec2 q; void main(){ ${frag} }`,
      }));
      mesh.renderOrder = order; // after the splats
      mesh.visible = false;
      scene.add(mesh);
      return { mesh, age: 1, life: 0, from: 1, to: 1, strength: 0 };
    };
    for (let i = 0; i < RINGS; i++) this.rings.push(mark("float d=length(q); float k=smoothstep(.86,.94,d)*smoothstep(1.,.95,d)+.5*smoothstep(.66,.74,d)*smoothstep(.82,.76,d)+.25*smoothstep(.46,.54,d)*smoothstep(.62,.56,d); gl_FragColor=vec4(.86,.89,.84,k*a);", 6));
    for (let i = 0; i < PRINTS; i++) this.prints.push(mark("float d=length(vec2(q.x*2.4,q.y)); gl_FragColor=vec4(.05,.06,.05,a*smoothstep(1.,.6,d));", 5));
  }

  private bit(at: [number, number, number], v: [number, number, number], size: number, life: number, tint: THREE.Color, fall = 9.8) {
    const i = this.next;
    this.next = (i + 1) % MAX;
    this.bits[i] = { v, age: 0, life, size, fall };
    const g = this.points.geometry;
    (g.attributes.position as THREE.BufferAttribute).setXYZ(i, at[0], at[2], -at[1]);
    const k = 0.8 + Math.random() * 0.35;
    (g.attributes.tint as THREE.BufferAttribute).setXYZ(i, tint.r * k, tint.g * k, tint.b * k);
    g.attributes.tint.needsUpdate = true;
  }
  private lay(list: Mark[], x: number, y: number, z: number, from: number, to: number, life: number, strength: number, turn = 0) {
    const m = list.shift()!;
    list.push(m);
    Object.assign(m, { age: 0, life, from, to, strength });
    m.mesh.position.set(x, z, -y);
    m.mesh.rotation.y = turn;
    m.mesh.visible = true;
  }

  /** Water thrown up at the surface. Power is the speed of the impact: 0.6 a step, 6 a jump from the bridge. */
  splash(x: number, y: number, level: number, power: number) {
    const n = Math.round(6 + Math.min(110, power * 18));
    const up = 0.6 + power * 0.55;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.12 + Math.random() * 0.15;
      const out = (0.25 + Math.random() * 0.75) * (0.3 + power * 0.22);
      this.bit([x + Math.cos(a) * r, y + Math.sin(a) * r, level + 0.02], [Math.cos(a) * out, Math.sin(a) * out, up * (0.35 + Math.random() * 0.75)], 0.012 + Math.random() * (0.014 + power * 0.003), 0.5 + up * 0.16, WATER);
    }
    this.ring(x, y, level, 0.5 + power * 0.35, Math.min(1, 0.35 + power * 0.12));
    if (power > 2) this.ring(x, y, level, 0.3 + power * 0.18, 0.7);
  }
  ring(x: number, y: number, level: number, size: number, strength = 0.4) {
    this.lay(this.rings, x, y, level + 0.02, size * 0.25, size * 2, 1.1 + size * 0.5, strength);
  }
  drip(x: number, y: number, z: number) {
    this.bit([x + spread(0.16), y + spread(0.16), z], [0, 0, -0.2], 0.014, 0.55, WATER);
  }
  dust(x: number, y: number, z: number, power: number, leaves = false) {
    const n = Math.round(4 + power * 5);
    for (let i = 0; i < n; i++) {
      const leaf = leaves && i % 3 === 0;
      this.bit([x + spread(0.15), y + spread(0.15), z + 0.03], [spread(0.5 + power * 0.12), spread(0.5 + power * 0.12), 0.25 + Math.random() * (0.4 + power * 0.12)], leaf ? 0.03 : 0.03 + Math.random() * 0.035, leaf ? 0.9 : 0.55, leaf ? LEAF : SAND, leaf ? 3 : 1.6);
    }
  }
  print(x: number, y: number, z: number, yaw: number, wet: number) {
    this.lay(this.prints, x, y, z + 0.015, 0.27, 0.27, PRINT_S, 0.5 * wet, yaw - Math.PI / 2);
  }

  /** Something moves over the scene (rings), or over the person's layer (drops, dust). Wet prints fade without asking for frames. */
  get inScene() {
    return this.rings.some((r) => r.age < r.life);
  }
  get inLayer() {
    return this.points.visible;
  }

  update(dt: number, px: number) {
    const g = this.points.geometry;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const look = g.attributes.look as THREE.BufferAttribute;
    let live = false;
    this.bits.forEach((b, i) => {
      if (b.age >= b.life) return look.setXY(i, 0, 0);
      live = true;
      b.age += dt;
      b.v[2] -= b.fall * dt;
      pos.setXYZ(i, pos.getX(i) + b.v[0] * dt, pos.getY(i) + b.v[2] * dt, pos.getZ(i) - b.v[1] * dt);
      const k = Math.max(0, 1 - b.age / b.life);
      look.setXY(i, b.size * (b.fall < 3 ? 1.6 - k * 0.6 : 1), (b.fall < 3 ? 0.3 : 0.75) * k);
    });
    pos.needsUpdate = look.needsUpdate = true;
    this.points.visible = live;
    this.points.material.uniforms.px.value = px;
    for (const m of [...this.rings, ...this.prints]) {
      if (!m.mesh.visible) continue;
      m.age += dt;
      const k = Math.min(1, m.age / m.life);
      m.mesh.visible = k < 1;
      m.mesh.scale.setScalar(m.from + (m.to - m.from) * Math.sqrt(k));
      m.mesh.material.uniforms.a.value = m.strength * (1 - k) ** 1.5 * (m.life === PRINT_S ? 1 : 0.55);
    }
  }
  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.layer.remove(this.points);
    this.rings[0].mesh.geometry.dispose();
    for (const m of [...this.rings, ...this.prints]) {
      this.scene.remove(m.mesh);
      m.mesh.material.dispose();
    }
  }
}

/** The water at the team's design level, which the pictures of the scene do not show: opaque and muddy, hiding the low water below it. */
export function highWater(w: WalkData, offset: [number, number, number]): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null {
  if (w.water?.high === undefined) return null;
  const at: number[] = [];
  const step = 2;
  const c = w.cell * step;
  for (let j = 0; j + step < w.ny; j += step)
    for (let i = 0; i + step < w.nx; i += step) {
      const x = w.x0 + (i + step / 2) * w.cell;
      const y = w.y0 + (j + step / 2) * w.cell;
      const l = waterAt(w, x, y, true);
      if (l === null) continue;
      const g = groundAt(w, x, y);
      // Closed cells (trunks, posts) stand in the water when open ground beside them is under it.
      const wet = g !== null ? g < l + 0.6 : // on under the bank, whose picture then draws the waterline
        [[c, 0], [-c, 0], [0, c], [0, -c]].some(([a, b]) => (groundAt(w, x + a, y + b) ?? Infinity) < l);
      if (!wet) continue;
      const [a, b, n, s] = [x - c / 2, x + c / 2, -(y + c / 2), -(y - c / 2)];
      at.push(a, l, s, b, l, s, b, l, n, a, l, s, b, l, n, a, l, n);
    }
  if (!at.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { t: { value: 0 } },
    vertexShader: "varying vec3 w; void main(){ vec4 p=modelMatrix*vec4(position,1.); w=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }",
    fragmentShader: `uniform float t; varying vec3 w;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){
        vec2 q=w.xz+vec2(t*.12,t*.05); float e=.06;
        float a=n(q*2.3)+.5*n(q*5.1-t*.2);
        vec3 nor=normalize(vec3((a-n((q+vec2(e,0))*2.3)-.5*n((q+vec2(e,0))*5.1-t*.2))*.9,1.,(a-n((q+vec2(0,e))*2.3)-.5*n((q+vec2(0,e))*5.1-t*.2))*.9));
        vec3 v=normalize(cameraPosition-w); float f=.04+.6*pow(1.-max(0.,dot(nor,v)),4.);
        vec3 r=reflect(-v,nor); vec3 sky=mix(vec3(.10,.15,.07),vec3(.50,.60,.62),smoothstep(.15,.9,r.y));
        vec3 mud=vec3(.125,.115,.066)*(.85+.3*n(q*.7));
        float sun=pow(max(0.,dot(r,normalize(vec3(-.5,.75,.45)))),90.)*.5;
        gl_FragColor=vec4(mix(mud,sky,clamp(f,0.,.75))+sun,1.);
        #include <colorspace_fragment>
      }`,
  }));
  m.position.set(offset[0], offset[2], -offset[1]);
  m.renderOrder = -1; // before the splats: what lies below it is hidden by depth
  return m;
}
