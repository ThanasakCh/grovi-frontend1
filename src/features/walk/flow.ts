// The canal flows. The water in the pictures stands still, so its own splats are given a slow drift of light and a
// slight sway: they stay behind the grass and trunks in front of them, and keep their reflections.
import * as THREE from "three";
import type { Axis } from "./chainage";

const MAX = 24;

export interface Flow {
  /** Call before a frame is drawn. */
  tick: (seconds: number, camera: THREE.PerspectiveCamera) => void;
}

const NOISE = `
float flowHash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float flowNoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(flowHash(i),flowHash(i+vec2(1,0)),f.x),mix(flowHash(i+vec2(0,1)),flowHash(i+vec2(1,1)),f.x),f.y); }
`;
const swap = (s: string, from: string, to: string) => {
  if (s.split(from).length !== 2) throw new Error("the shader of the splats has changed");
  return s.replace(from, () => to);
};

/** `axis` runs downstream, `level` is the water in the pictures, `half` its width to each side of the axis. */
export function addFlow(material: THREE.ShaderMaterial, axis: Axis, level: number, half: number): Flow {
  const line = axis.slice(0, MAX).map(([, x, y]) => new THREE.Vector2(x, -y));
  const n = line.length;
  while (line.length < MAX) line.push(line[n - 1]);
  const uniforms = {
    flowTime: { value: 0 },
    flowCam: { value: new THREE.Matrix4() },
    flowRay: { value: new THREE.Matrix4() },
    flowLine: { value: line },
    flowDown: { value: line[n - 1].clone().sub(line[0]).normalize() },
    flowAt: { value: new THREE.Vector2(level, half) },
  };
  let v = material.vertexShader;
  let f = material.fragmentShader;
  v = swap(v, "void main() {", `${NOISE}
uniform float flowTime; uniform mat4 flowCam; uniform vec2 flowLine[${MAX}]; uniform vec2 flowAt;
flat out float vFlow;
float flowSide(vec2 p){ float d=1e9; for(int i=0;i<${n - 1};i++){ vec2 a=flowLine[i],b=flowLine[i+1]-a; float t=clamp(dot(p-a,b)/dot(b,b),0.,1.); vec2 q=p-a-b*t; d=min(d,dot(q,q)); } return sqrt(d); }
void main() {
    vFlow = 0.0;`);
  v = swap(v, "vRgba = rgba;", `vRgba = rgba;
    vec3 flowWorld = (flowCam * vec4(viewCenter, 1.0)).xyz;
    if (flowWorld.y < flowAt.x + 0.10 && flowWorld.y > flowAt.x - 6.0) {
        vFlow = 1.0 - smoothstep(flowAt.y * 0.72, flowAt.y, flowSide(flowWorld.xz));
        if (vFlow > 0.0) {
            vec2 sway = vec2(flowNoise(flowWorld.xz * 1.7 + flowTime * 0.5), flowNoise(flowWorld.xz * 1.7 + 9.0 - flowTime * 0.45)) - 0.5;
            viewCenter += (transpose(mat3(flowCam)) * vec3(sway.x, 0.0, sway.y)) * 0.09 * vFlow;
        }
    }`);
  f = swap(f, "void main() {", `${NOISE}
uniform float flowTime; uniform mat4 flowRay; uniform vec2 flowDown; uniform vec2 flowAt; uniform mat4 flowCam;
flat in float vFlow;
vec3 flowTint(vec3 c) {
    vec4 far = flowRay * vec4(vNdc.xy, 0.5, 1.0);
    vec3 eye = flowCam[3].xyz;
    vec3 ray = normalize(far.xyz / far.w - eye);
    if (ray.y > -0.01) return c;
    vec3 at = eye + ray * ((flowAt.x - eye.y) / ray.y);
    vec2 q = vec2(dot(at.xz, flowDown), dot(at.xz, vec2(-flowDown.y, flowDown.x)));
    float calm = smoothstep(45.0, 12.0, length(at - eye));
    float bend = flowNoise(vec2(q.x * 0.5 - flowTime * 0.22, q.y * 1.1)) - 0.5;
    float a = flowNoise(vec2(q.x * 1.1 - flowTime * 0.62, q.y * 5.4 + bend * 2.6));
    float b = flowNoise(vec2(q.x * 2.7 - flowTime * 1.15, q.y * 11.0 + bend * 4.0 + 7.0));
    float s = a * 0.62 + b * 0.38;
    float light = smoothstep(0.60, 0.82, s) - 0.55 * smoothstep(0.42, 0.18, s);
    float lum = dot(c, vec3(0.3, 0.55, 0.15));
    return max(vec3(0.0), c + (vec3(0.045, 0.05, 0.045) + c * 0.18 + 0.05 * lum) * light * calm * vFlow);
}
void main() {`);
  // The colour of a splat is read once, at the start of its fragment.
  f = swap(f, "vec4 rgba = vRgba;", "vec4 rgba = vRgba;\n    if (vFlow > 0.01) rgba.rgb = flowTint(rgba.rgb);");
  material.vertexShader = v;
  material.fragmentShader = f;
  Object.assign(material.uniforms, uniforms);
  material.needsUpdate = true;
  const inv = new THREE.Matrix4();
  return {
    tick(seconds, camera) {
      uniforms.flowTime.value = seconds % 3600;
      camera.updateMatrixWorld();
      uniforms.flowCam.value.copy(camera.matrixWorld);
      uniforms.flowRay.value.multiplyMatrices(camera.matrixWorld, inv.copy(camera.projectionMatrixInverse));
    },
  };
}
