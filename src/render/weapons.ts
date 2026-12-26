import * as THREE from 'three';
import { BENCH_COMMON } from './glsl';
import { Solid } from './solid';

export type SharedBenchUniforms = Record<string, THREE.IUniform>;

const WEAPON_V = /* glsl */ `
attribute vec4 dat;
attribute float ao;
varying vec3 vN, vW, vL;
varying vec4 vD;
varying float vA;
void main() {
  vL = position;
  vD = dat;
  vA = ao;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const WEAPON_F = /* glsl */ `
varying vec3 vN, vW, vL;
varying vec4 vD;
varying float vA;
uniform float uGlow;
uniform vec3 uEdgeTint;

float scr(vec2 p, float a, float f) {
  p = rot2(a) * p;
  float n = textureLod(uNz, vec2(p.x * f, p.y * f * 0.025), 0.0).r;
  float m = textureLod(uNz, vec2(p.x * f * 2.3 + 0.3, p.y * f * 0.055 + 0.7), 0.0).g;
  return smoothstep(0.71, 0.81, n) * 0.6 + smoothstep(0.84, 0.94, m) * 0.5;
}

void main() {
  int P = int(floor(vD.x + 0.001));
  float ed = vD.y;
  float u = vD.z;
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  if (dot(N, V) < 0.0) N = normalize(N - 1.02 * dot(N, V) * V);

  vec2 q = vL.xy * 1.1;
  vec4 n0 = nz(q * 0.65);
  vec4 n1 = nz(q * 3.1);
  vec4 n2 = nz(q * 11.5);
  float br = nz(vec2(vL.x * 1.6, vL.y * 26.0)).g;
  float br2 = nz(vec2(vL.x * 5.2, vL.y * 52.0)).r;
  float sc = scr(q, 0.06, 8.0) + scr(q, 0.52, 12.0) * 0.7;
  float h = 0.0;
  float coat = 0.0;
  Mat m = Mat(vec3(0.5), 1.0, 0.25, vA, 0.04, vec3(0.0));

  if (P == 1 || P == 5) {
    // Folded steel (P=1 bright kasumi yanagiba, P=5 darker kurouchi/katana forge)
    float darkMul = P == 5 ? 0.45 : 1.0;
    float hamon = 0.34 + 0.055 * sin(vL.x * 14.0) + 0.12 * (nz(vec2(vL.x * 1.5, 0.4)).r - 0.5);
    float edgeMask = smoothstep(hamon + 0.045, hamon - 0.015, u);
    float fold = nz(vec2(vL.x * 0.7 + n0.r * 0.25, vL.y * 8.0)).g;
    float nie = smoothstep(0.84, 0.98, n2.r) * exp(-abs(u - hamon) * 18.0);
    vec3 darkBody = vec3(0.11, 0.12, 0.14) * darkMul * (0.72 + 0.52 * fold);
    vec3 brightEdge = vec3(0.86, 0.88, 0.92) * (0.88 + 0.18 * br);
    m.a = mix(darkBody, brightEdge, edgeMask * 0.92 + 0.14 * darkMul);
    m.a += vec3(0.24) * exp(-abs(u - hamon) * 44.0) * (0.5 + 0.5 * n2.g) + nie * 0.22;
    m.m = 0.96;
    m.r = mix(0.22 + 0.10 * fold, 0.055 + 0.04 * br2, edgeMask);
    float rub = ed * smoothstep(0.25, 0.72, n1.r + 0.25) * 0.78;
    m.a = mix(m.a, vec3(0.96, 0.97, 1.0), rub);
    m.r = mix(m.r, 0.045, rub);
    m.a *= 1.0 + sc * 0.18;
    m.r = sat(m.r + sc * 0.06);
    h = (br - 0.5) * 0.00045 + (fold - 0.5) * 0.00035 - sc * 0.00018;
    m.e = uEdgeTint * uGlow * smoothstep(0.36, 0.0, u) * 2.1;
  } else if (P == 2) {
    // Hammered copper / bronze habaki collar or tsuba guard
    m.a = vec3(0.64, 0.38, 0.20) * (0.75 + 0.38 * n0.r);
    m.m = 0.94;
    m.r = 0.18 + 0.14 * n1.r;
    h = (n0.b - 0.5) * 0.0008;
  } else if (P == 3) {
    // Polished buffalo-horn ferrule / glossy black saya lacquer
    m.a = vec3(0.024, 0.022, 0.026) * (0.8 + 0.4 * n1.g);
    m.m = 0.0;
    m.f0 = 0.06;
    m.r = 0.12 + 0.10 * n0.g;
    coat = 0.85;
    h = (n1.r - 0.5) * 0.0003;
  } else if (P == 4) {
    // Octagonal charred walnut / magnolia wa-handle
    float grain = nz(vec2(vL.x * 0.85, vL.y * 10.0 + vL.z * 10.0 + n0.r * 0.5)).r;
    m.a = mix(vec3(0.085, 0.052, 0.028), vec3(0.19, 0.115, 0.062), grain) * (0.72 + 0.36 * vA);
    m.m = 0.0;
    m.f0 = 0.04;
    m.r = 0.46 + 0.22 * grain;
    h = (grain - 0.5) * 0.0014;
  } else if (P == 6) {
    // Diamond-woven crimson/charcoal tsuka-ito cord wrap
    float w1 = vL.x * 26.0;
    float w2 = vL.y * 16.0;
    float th = abs(sin(w1 + w2)) * (0.55 + 0.45 * abs(cos(w2 * 1.4)));
    m.a = mix(vec3(0.04, 0.015, 0.02), vec3(0.14, 0.03, 0.045), n1.r) * (0.55 + 0.65 * th);
    m.m = 0.0;
    m.r = 0.58;
    h = th * 0.003;
  }

  // Water beads clinging to cold steel
  if ((P == 1 || P == 5) && uWet > 0.01) {
    float bh = 0.0, on = 0.0;
    for (int k = 0; k < 2; k++) {
      float s = k == 0 ? 14.0 : 32.0;
      vec2 g = rot2(float(k) * 1.1 + 0.3) * vL.xy * s + float(k) * 2.7;
      vec2 cell = floor(g);
      vec2 rnd = h22(cell + float(k) * 13.0);
      vec2 f = fract(g) - 0.5 - (rnd - 0.5) * 0.58;
      float R = 0.19 * (0.35 + 0.65 * h21(cell + 5.1)) * step(h21(cell + 8.3), (k == 0 ? 0.16 : 0.22) * uWet);
      float d = length(f);
      if (d < R) {
        bh = max(bh, sqrt(R * R - d * d) / s * 0.9);
        on = 1.0;
      }
    }
    h += bh;
    m.r = mix(m.r * mix(1.0, 0.72, uWet), 0.035, on);
    coat = max(coat, on * 0.9);
  }

  N = bumpGrad(N, vW, h);
  vec3 c = shadeBench(vW, N, V, m, 0.0, coat);
  gl_FragColor = vec4(c, 1.0);
}`;

function octRing(x: number, ry: number, rz: number, yc = 0.04): [number, number, number][] {
  const f = 0.42;
  return [
    [x, yc + ry, rz * f],
    [x, yc + ry * f, rz],
    [x, yc - ry * f, rz],
    [x, yc - ry, rz * f],
    [x, yc - ry, -rz * f],
    [x, yc - ry * f, -rz],
    [x, yc + ry * f, -rz],
    [x, yc + ry, -rz * f],
  ];
}

function makeWeaponMat(shared: SharedBenchUniforms, edgeTint: string) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uGlow: { value: 0 },
      uEdgeTint: { value: new THREE.Color(edgeTint) },
    },
    vertexShader: WEAPON_V,
    fragmentShader: BENCH_COMMON + WEAPON_F,
    side: THREE.DoubleSide,
  });
}

/** Chef 0: Authentic Japanese Yanagiba / Gyuto chef knife */
export function buildSolidYanagiba(shared: SharedBenchUniforms, scale = 1.85): { group: THREE.Group; mat: THREE.ShaderMaterial } {
  const S = new Solid();
  const len = 2.35;
  const secs: [number, number, number][][] = [];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = t * len;
    const tipCurve = Math.pow(Math.max(0, (t - 0.62) / 0.38), 1.85);
    const ySpine = 0.21 - 0.025 * t - 0.21 * tipCurve;
    const yEdge = -0.14 + 0.01 * t + 0.14 * Math.pow(Math.max(0, (t - 0.56) / 0.44), 2.15);
    const yShinogi = yEdge + (ySpine - yEdge) * 0.56;
    const thick = (1 - 0.72 * t) * 0.036;
    const spineT = thick * (1 - 0.35 * tipCurve);
    secs.push([
      [x, yEdge, 0],
      [x, yShinogi, thick],
      [x, ySpine, spineT * 0.78],
      [x, ySpine, -spineT * 0.78],
      [x, yShinogi, -thick * 0.55],
    ]);
  }
  S.loft(1, secs, { smooth: false, edge: [1, 0.85, 0.9, 0.9, 0.55], uCoords: [0, 0.58, 1, 1, 0.58] });
  S.loft(2, [
    [[-0.01, -0.155, 0], [-0.01, -0.12, 0.056], [-0.01, 0.22, 0.052], [-0.01, 0.225, -0.052], [-0.01, -0.12, -0.056]],
    [[-0.14, -0.165, 0], [-0.14, -0.13, 0.06], [-0.14, 0.235, 0.056], [-0.14, 0.24, -0.056], [-0.14, -0.13, -0.06]],
  ], { smooth: false, edge: [0.8, 0.5, 0.8, 0.8, 0.5] });
  S.loft(3, [octRing(-0.14, 0.135, 0.092), octRing(-0.34, 0.142, 0.098)], { smooth: false, edge: Array(8).fill(0.55) });
  S.loft(4, [octRing(-0.34, 0.144, 0.1), octRing(-1.05, 0.168, 0.118), octRing(-1.08, 0.15, 0.105)], { smooth: false, edge: Array(8).fill(0.5) });

  const mat = makeWeaponMat(shared, '#ff9848');
  const mesh = new THREE.Mesh(S.done(), mat);
  mesh.scale.setScalar(scale);
  mesh.castShadow = true;
  const group = new THREE.Group();
  group.add(mesh);
  return { group, mat };
}

/** Chef 1: Curved folded-steel Katana (three-swords signature style) */
export function buildSolidKatana(shared: SharedBenchUniforms, scale = 1.65): { group: THREE.Group; mat: THREE.ShaderMaterial } {
  const S = new Solid();
  const len = 4.4;
  const secs: [number, number, number][][] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = t * len;
    const bend = 0.18 * t * t;
    const tip = Math.pow(Math.max(0, (t - 0.86) / 0.14), 1.6);
    const yEdge = -0.11 + bend + 0.18 * tip;
    const ySpine = 0.12 - 0.025 * t + bend - 0.03 * tip;
    const yShinogi = yEdge + (ySpine - yEdge) * 0.6;
    const thick = (1 - 0.62 * t) * 0.032;
    secs.push([
      [x, yEdge, 0],
      [x, yShinogi, thick],
      [x, ySpine, thick * 0.72],
      [x, ySpine, -thick * 0.72],
      [x, yShinogi, -thick],
    ]);
  }
  S.loft(5, secs, { smooth: false, edge: [1, 0.9, 0.85, 0.85, 0.9], uCoords: [0, 0.6, 1, 1, 0.6] });
  // Brass habaki + oval tsuba guard + diamond-wrapped hilt
  S.loft(2, [octRing(-0.02, 0.13, 0.055, 0), octRing(-0.16, 0.14, 0.06, 0)], { smooth: false, edge: Array(8).fill(0.75) });
  S.loft(2, [octRing(-0.16, 0.34, 0.24, 0), octRing(-0.22, 0.34, 0.24, 0)], { smooth: false, edge: Array(8).fill(0.95) });
  S.loft(6, [octRing(-0.22, 0.125, 0.088, 0), octRing(-1.32, 0.14, 0.098, 0.04)], { smooth: false, edge: Array(8).fill(0.45) });

  const mat = makeWeaponMat(shared, '#7cc0ff');
  const mesh = new THREE.Mesh(S.done(), mat);
  mesh.scale.setScalar(scale);
  mesh.castShadow = true;
  const group = new THREE.Group();
  group.add(mesh);
  return { group, mat };
}

/** Chef 2: Heavy Kurouchi Nakiri / Cleaver */
export function buildSolidCleaver(shared: SharedBenchUniforms, scale = 1.68): { group: THREE.Group; mat: THREE.ShaderMaterial } {
  const S = new Solid();
  const len = 1.95;
  const secs: [number, number, number][][] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const x = t * len;
    const yEdge = -0.34 + 0.06 * Math.pow(Math.max(0, (t - 0.72) / 0.28), 2.0);
    const ySpine = 0.28 - 0.08 * Math.pow(Math.max(0, (t - 0.78) / 0.22), 2.0);
    const yBevel = yEdge + (ySpine - yEdge) * 0.36;
    const thick = (1 - 0.45 * t) * 0.042;
    secs.push([
      [x, yEdge, 0],
      [x, yBevel, thick],
      [x, ySpine, thick * 0.9],
      [x, ySpine, -thick * 0.9],
      [x, yBevel, -thick],
    ]);
  }
  S.loft(5, secs, { smooth: false, edge: [1, 0.75, 0.85, 0.85, 0.75], uCoords: [0, 0.36, 1, 1, 0.36] });
  S.loft(3, [octRing(-0.01, 0.14, 0.095, 0.05), octRing(-0.22, 0.145, 0.1, 0.05)], { smooth: false, edge: Array(8).fill(0.55) });
  S.loft(4, [octRing(-0.22, 0.15, 0.105, 0.05), octRing(-0.98, 0.17, 0.115, 0.05)], { smooth: false, edge: Array(8).fill(0.5) });

  const mat = makeWeaponMat(shared, '#ffd068');
  const mesh = new THREE.Mesh(S.done(), mat);
  mesh.scale.setScalar(scale);
  mesh.castShadow = true;
  const group = new THREE.Group();
  group.add(mesh);
  return { group, mat };
}

/** Glossy lacquered katana scabbard (saya) */
export function buildSolidSaya(shared: SharedBenchUniforms, scale = 1.65): THREE.Mesh {
  const S = new Solid();
  const secs: [number, number, number][][] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    secs.push(octRing(t * 4.35, 0.16, 0.085, 0.18 * t * t));
  }
  S.loft(3, secs, { smooth: false, edge: Array(8).fill(0.55) });
  const m = new THREE.Mesh(S.done(), makeWeaponMat(shared, '#7cc0ff'));
  m.scale.setScalar(scale);
  m.castShadow = true;
  return m;
}

