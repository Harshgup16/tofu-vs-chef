import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CutLine } from '../sim/poly';
import { BENCH_COMMON } from './glsl';
import { createContactShadow, type ContactShadow } from './room';
import type { SharedBenchUniforms } from './weapons';

export interface PropPack {
  bowl: THREE.Group;
  matcha: THREE.Group;
  sakeGreen: THREE.Group;
  whisky: THREE.Group;
  utensils: THREE.Group;
  copperPots: THREE.Group;
}

export async function loadPropPack(): Promise<PropPack> {
  const loader = new GLTFLoader();
  const [bowl, matcha, sakeGreen, whisky, utensils, copperPots] = await Promise.all([
    loader.loadAsync('/prop_bowl.glb'),
    loader.loadAsync('/prop_bowl_matcha.glb'),
    loader.loadAsync('/prop_sake_green.glb'),
    loader.loadAsync('/prop_whisky.glb'),
    loader.loadAsync('/prop_utensils.glb'),
    loader.loadAsync('/prop_copper_pots.glb'),
  ]);
  const prep = (g: THREE.Group, envI: number, roughMul = 1.0) => {
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        // Never cast dynamic shadow-map passes from 100k+ tris of static props — contact shadows handle grounding cleanly!
        m.castShadow = false;
        m.receiveShadow = false;
        m.frustumCulled = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.envMapIntensity = envI;
            mat.roughness = Math.min(1, mat.roughness * roughMul);
            // Only keep DoubleSide for open bowls/matcha where interior faces show
            mat.side = THREE.FrontSide;
          }
        }
      }
    });
    return g;
  };
  const bowlPrep = prep(bowl.scene, 1.05, 0.72);
  const matchaPrep = prep(matcha.scene, 0.9, 0.85);
  for (const g of [bowlPrep, matchaPrep]) {
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const mats = Array.isArray((o as THREE.Mesh).material) ? ((o as THREE.Mesh).material as THREE.Material[]) : [(o as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) mat.side = THREE.DoubleSide;
      }
    });
  }
  return {
    bowl: bowlPrep,
    matcha: matchaPrep,
    sakeGreen: prep(sakeGreen.scene, 1.45, 0.55),
    whisky: prep(whisky.scene, 1.55, 0.5),
    utensils: prep(utensils.scene, 1.3, 0.7),
    copperPots: prep(copperPots.scene, 1.45, 0.65),
  };
}

interface PropDef {
  mat: string;
  solid?: boolean;
  prof: [number, number][];
}

const PROP_DEFS: Record<string, PropDef> = {
  sake: {
    mat: 'brown',
    prof: [[0, 0], [0.36, 0], [0.42, 0.06], [0.42, 1.75], [0.39, 1.98], [0.18, 2.42], [0.145, 2.82], [0.17, 2.84], [0.17, 2.92], [0, 2.92]],
  },
  soy: {
    mat: 'glass',
    prof: [[0, 0], [0.3, 0], [0.34, 0.05], [0.34, 1.15], [0.14, 1.55], [0.12, 1.75], [0.15, 1.77], [0.15, 1.95], [0, 1.95]],
  },
  jar: {
    mat: 'glaze',
    prof: [[0, 0], [0.4, 0], [0.52, 0.16], [0.56, 0.62], [0.5, 1.02], [0.38, 1.16], [0.42, 1.2], [0.42, 1.3], [0.1, 1.38], [0.12, 1.5], [0, 1.52]],
  },
  radish: {
    mat: 'radish',
    solid: true,
    prof: [[0, 0], [0.02, 0.01], [0.035, 0.12], [0.07, 0.32], [0.13, 0.6], [0.2, 0.95], [0.262, 1.35], [0.3, 1.8], [0.318, 2.3], [0.32, 2.75], [0.305, 3], [0.27, 3.14], [0.21, 3.22], [0.12, 3.26], [0, 3.27]],
  },
  bowl: {
    mat: 'white',
    prof: [[0, 0.06], [0.22, 0.06], [0.24, 0], [0.28, 0], [0.29, 0.08], [0.48, 0.26], [0.62, 0.52], [0.6, 0.53], [0.45, 0.3], [0.24, 0.13], [0, 0.12]],
  },
  cup: {
    mat: 'blue',
    prof: [[0, 0.05], [0.2, 0.05], [0.22, 0], [0.25, 0], [0.32, 0.1], [0.36, 0.46], [0.36, 0.8], [0.33, 0.8], [0.33, 0.46], [0.28, 0.14], [0, 0.12]],
  },
  pot: {
    mat: 'copper',
    prof: [[0, 0], [0.6, 0], [0.64, 0.05], [0.64, 0.86], [0.69, 0.88], [0.69, 0.92], [0.62, 0.92], [0.6, 0.1], [0, 0.08]],
  },
};

const PROP_LAYOUT: [string, number, number, number?][] = [
  ['sake', -3.2, -5.2], ['soy', -3.9, -4.5], ['bowl', 3.1, -4.2, 3], ['radish', 3.3, -8.4],
  ['cup', -3.1, -8.1, 2], ['jar', -3.8, -9.6], ['pot', 3.3, -11.8], ['soy', 2.8, -13.4],
  ['sake', -3.1, -13], ['bowl', -3.4, -15.6, 4], ['radish', 2.9, -16.4], ['radish', 3.6, -16],
  ['jar', 3.2, -19.2], ['cup', -2.9, -18.8, 3], ['sake', -3.5, -20.9], ['pot', -3.2, -23.2],
  ['bowl', 3.1, -22.6, 5], ['soy', 2.9, -25.4], ['jar', -3, -26.2], ['sake', 3.4, -27.2],
  ['radish', -2.9, -28.2],
];

const COUNTER_Y = -0.5;

const PROP_V = /* glsl */ `
varying vec3 vW, vN, vL;
void main() {
  vL = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const GLASS_F = /* glsl */ `
varying vec3 vW, vN, vL;
uniform vec3 uGlassTint;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  if (!gl_FrontFacing) N = -N;
  float nv = max(dot(N, V), 0.0);
  vec4 w = nz(vec2(atan(vL.x, vL.z) * 1.2, vL.y * 1.8));
  N = normalize(N + vec3((w.r - 0.5) * 0.032, (w.g - 0.5) * 0.018, (w.b - 0.5) * 0.032));
  float edge = pow(1.0 - nv, 2.4);
  // Real dark sake glass obeys Beer-Lambert: obsidian-dark core, rich amber glow at thin shoulders/edges
  vec3 body = uGlassTint * mix(0.18, 0.92, pow(nv, 1.4)) + uGlassTint * edge * 0.55;
  // Borosilicate glass IOR 1.52 -> Schlick F0 = 0.0426 (physicallybased.info)
  float F = 0.043 + 0.957 * pow(1.0 - nv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 tubeHi = evalTube(vW, N, V, vec3(0.043), vec3(0.0), 0.018, 1.0, 0.0);
  vec3 keyHi = evalLight(normalize(uKeyDir), uKeyCol, N, V, vec3(0.043), vec3(0.0), 0.026, 0.0);
  vec3 col = body * 0.52 + envFilmSet(R, 0.02) * F * 1.65 + (tubeHi + keyHi) * 1.45;
  gl_FragColor = vec4(col, 1.0);
}`;

const CERAMIC_F = /* glsl */ `
varying vec3 vW, vN, vL;
uniform vec3 uGlazeA;
uniform vec3 uGlazeB;
uniform vec3 uClay;
uniform float uMaxY;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  if (!gl_FrontFacing) N = -N;
  float tY = sat(vL.y / max(uMaxY, 0.2));
  vec4 n0 = nz(vec2(atan(vL.x, vL.z) * 1.4, vL.y * 4.2));
  vec4 n1 = nz(vL.xz * 7.5 + vL.y * 3.0);
  float speckle = smoothstep(0.76, 0.90, nz(vL.xz * 26.0 + vL.y * 19.0).b);
  float wheel = sin(vL.y * 115.0 + n0.r * 2.2) * 0.5 + 0.5;
  float glazed = smoothstep(0.14, 0.24, tY);
  vec3 gCol = mix(uGlazeA, uGlazeB, sat(tY * 0.85 + (n0.g - 0.5) * 0.4));
  gCol *= 1.0 - speckle * 0.3;
  vec3 col = mix(uClay * (0.85 + 0.3 * n1.r), gCol, glazed);
  float rough = mix(0.84, 0.14 + 0.12 * n1.g, glazed);
  float ao = smoothstep(0.0, 0.25, tY) * 0.45 + 0.55;
  if (!gl_FrontFacing) ao *= 0.82;
  N = bumpGrad(N, vW, wheel * 0.0016 + (n1.r - 0.5) * 0.0014);
  // Porcelain / glazed ceramic IOR 1.50 -> F0 = 0.04 (physicallybased.info)
  Mat m = Mat(col, 0.0, rough, ao, mix(0.032, 0.04, glazed), vec3(0.0));
  vec3 c = shadeBench(vW, N, V, m, 0.0, glazed * 0.85);
  gl_FragColor = vec4(c, 1.0);
}`;

const COPPER_F = /* glsl */ `
varying vec3 vW, vN, vL;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  if (!gl_FrontFacing) N = -N;
  float br = nz(vec2(atan(vL.x, vL.z) * 2.0, vL.y * 28.0)).g;
  vec4 n0 = nz(vL.xz * 3.0 + vL.y * 2.0);
  // Aged kitchen copper calibrated from physicallybased.info linear Copper (0.932, 0.623, 0.522)
  vec3 col = vec3(0.84, 0.55, 0.45) * (0.76 + 0.34 * n0.r);
  N = bumpGrad(N, vW, (br - 0.5) * 0.0008);
  Mat m = Mat(col, 1.0, 0.20 + 0.14 * br, 0.92, 0.04, vec3(0.0));
  gl_FragColor = vec4(shadeBench(vW, N, V, m, 0.0, 0.0), 1.0);
}`;

interface WholeProp {
  mesh: THREE.Mesh;
  visual?: THREE.Object3D;
  kind: string;
  x: number;
  y: number;
  z: number;
  r: number;
  h: number;
}

interface SlicedHalf {
  mesh: THREE.Object3D;
  t: number;
  hold: number;
  y0: number;
  v: THREE.Vector3;
  w: THREE.Vector3;
}

export class CounterProps {
  group = new THREE.Group();
  private whole: WholeProp[] = [];
  private parts: SlicedHalf[] = [];
  private spots: ContactShadow[] = [];
  private geos: Record<string, THREE.LatheGeometry> = {};
  private mats: Record<string, THREE.Material>;
  private onClink: (big: boolean) => void;
  private pack: PropPack | null = null;

  constructor(onClink: (big: boolean) => void, shared: SharedBenchUniforms) {
    this.onClink = onClink;

    const glass = (tint: string) =>
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uGlassTint: { value: new THREE.Color(tint) } },
        vertexShader: PROP_V,
        fragmentShader: BENCH_COMMON + GLASS_F,
        side: THREE.DoubleSide,
      });

    const ceramic = (a: string, b: string, clay: string, maxY: number) =>
      new THREE.ShaderMaterial({
        uniforms: {
          ...shared,
          uGlazeA: { value: new THREE.Color(a) },
          uGlazeB: { value: new THREE.Color(b) },
          uClay: { value: new THREE.Color(clay) },
          uMaxY: { value: maxY },
        },
        vertexShader: PROP_V,
        fragmentShader: BENCH_COMMON + CERAMIC_F,
        side: THREE.DoubleSide,
      });

    this.mats = {
      brown: glass('#2a0b01'),
      glass: glass('#0b0502'),
      glaze: ceramic('#182834', '#2e4a5e', '#3a2c22', 1.52),
      white: ceramic('#c7baa2', '#e4dac6', '#4a3525', 0.53),
      blue: ceramic('#101828', '#2a4168', '#382a20', 0.8),
      radish: new THREE.MeshPhysicalMaterial({ color: '#e2dcc8', roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.2, side: THREE.DoubleSide }),
      copper: new THREE.ShaderMaterial({
        uniforms: { ...shared },
        vertexShader: PROP_V,
        fragmentShader: BENCH_COMMON + COPPER_F,
        side: THREE.DoubleSide,
      }),
    };

    for (const key in PROP_DEFS) {
      this.geos[key] = new THREE.LatheGeometry(
        PROP_DEFS[key].prof.map(([r, y]) => new THREE.Vector2(r, y)),
        40
      );
    }
    this.reset();
  }

  setPack(pack: PropPack): void {
    this.pack = pack;
    this.reset();
  }

  reset(): void {
    for (const p of this.whole) {
      p.mesh.removeFromParent();
      p.visual?.removeFromParent();
    }
    for (const p of this.parts) {
      p.mesh.removeFromParent();
      if ((p.mesh as THREE.Mesh).isMesh) (p.mesh as THREE.Mesh).geometry.dispose();
    }
    for (const s of this.spots) {
      s.removeFromParent();
      (s.material as THREE.Material).dispose();
    }
    this.whole.length = 0;
    this.parts.length = 0;
    this.spots.length = 0;

    for (const [kind, x, z, stack = 1] of PROP_LAYOUT) {
      const def = PROP_DEFS[kind];
      const maxR = Math.max(...def.prof.map((p) => p[0]));
      const maxH = Math.max(...def.prof.map((p) => p[1]));
      for (let i = 0; i < stack; i++) {
        const y = COUNTER_Y + i * (kind === 'cup' ? 0.34 : kind === 'bowl' ? 0.28 : 0.2);
        const mesh = new THREE.Mesh(this.geos[kind], this.mats[def.mat]);
        mesh.position.set(x, y, z);
        mesh.rotation.y = x * 7 + i;
        this.group.add(mesh);

        let visual: THREE.Object3D | undefined;
        if (this.pack) {
          let src: THREE.Group | null = null;
          let sc = 1;
          if (kind === 'bowl') { src = this.pack.bowl; sc = 5.4; }
          else if (kind === 'cup') { src = this.pack.matcha; sc = 5.3; }
          else if (kind === 'soy') { src = this.pack.sakeGreen; sc = 7.4; }
          else if (kind === 'sake') { src = this.pack.whisky; sc = 8.4; }
          if (src) {
            const c = src.clone(true);
            c.scale.setScalar(sc);
            c.position.set(x, y, z);
            // Face bottle kanji labels inward toward the camera & cutting board!
            c.rotation.y = kind === 'sake' || kind === 'soy' ? (x < 0 ? Math.PI * 0.35 : -Math.PI * 0.35) : x * 7 + i;
            this.group.add(c);
            visual = c;
            mesh.visible = false;
          }
        }

        const item: WholeProp = { mesh, visual, kind, x, y, z, r: maxR, h: maxH };
        if (kind === 'radish') {
          const rotZ = Math.sin(z * 9) * 0.22;
          mesh.rotation.set(Math.PI / 2, 0, rotZ);
          mesh.position.set(x + Math.sin(rotZ) * 1.63, -0.18, z - Math.cos(rotZ) * 1.63);
          item.r = 0.5;
          item.h = 0.64;
        }
        this.whole.push(item);

        if (i === 0) {
          const sh = createContactShadow(0.3, 0.85);
          sh.position.set(x, -0.488, z);
          sh.set(maxR * 0.92, maxR * 0.92, 1);
          if (kind === 'radish') {
            sh.set(0.2, 1.35, 0, 0.7);
            sh.rotation.y = -Math.sin(z * 9) * 0.22;
          }
          this.spots.push(sh);
          this.group.add(sh);
        }
      }
    }
  }

  pass(line: CutLine, zMin: number, zMax: number): void {
    let hit = 0;
    for (let i = this.whole.length - 1; i >= 0 && hit < 6; i--) {
      const p = this.whole[i];
      if (p.z > zMax || p.z < zMin) continue;
      const dist = line.n[0] * p.x + line.n[1] * (p.y + p.h / 2) - line.d;
      const span = Math.abs(line.n[0]) * p.r + Math.abs(line.n[1]) * (p.h / 2);
      if (Math.abs(dist) > span * 0.86) continue;
      this.whole.splice(i, 1);
      if (p.visual) {
        // Real GLB prop flies cleanly when struck by a slash!
        const sideSign = Math.sign(p.x) || 1;
        this.parts.push({
          mesh: p.visual,
          t: 0,
          hold: 0.04,
          y0: COUNTER_Y,
          v: new THREE.Vector3(sideSign * (2.4 + Math.random() * 1.4), 3.4 + Math.random() * 2.0, -0.8 + (Math.random() - 0.5) * 1.8),
          w: new THREE.Vector3((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 4, -sideSign * (3 + Math.random() * 3)),
        });
        p.mesh.removeFromParent();
      } else {
        p.mesh.updateMatrixWorld();
        this.splitMesh(p.mesh, line, PROP_DEFS[p.kind].solid ?? false);
        p.mesh.removeFromParent();
      }
      hit++;
    }
    if (hit) this.onClink(true);
  }

  private splitMesh(mesh: THREE.Mesh, line: CutLine, solid: boolean): void {
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const idx = geo.index!.array;
    const halves: [number[], number[]][] = [[[], []], [[], []]];
    const lv = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const ln = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const nVec = new THREE.Vector3(line.n[0], line.n[1], 0);
    const capPts: THREE.Vector3[] = [];

    for (let i = 0; i < idx.length; i += 3) {
      const dists = [0, 1, 2].map((k) => {
        lv[k].fromBufferAttribute(pos, idx[i + k]).applyMatrix4(mesh.matrixWorld);
        ln[k].fromBufferAttribute(nor, idx[i + k]).transformDirection(mesh.matrixWorld);
        return lv[k].dot(nVec) - line.d;
      });
      for (const side of [0, 1]) {
        const poly: [THREE.Vector3, THREE.Vector3][] = [];
        for (let k = 0; k < 3; k++) {
          const nk = (k + 1) % 3;
          const d0 = side ? -dists[k] : dists[k];
          const d1 = side ? -dists[nk] : dists[nk];
          if (d0 >= 0) poly.push([lv[k].clone(), ln[k].clone()]);
          if (d0 * d1 < 0) {
            const t = d0 / (d0 - d1);
            const pt = lv[k].clone().lerp(lv[nk], t);
            poly.push([pt, ln[k].clone().lerp(ln[nk], t).normalize()]);
            if (side === 0) capPts.push(pt);
          }
        }
        for (let k = 1; k < poly.length - 1; k++) {
          for (const [v, vn] of [poly[0], poly[k], poly[k + 1]]) {
            halves[side][0].push(v.x, v.y, v.z);
            halves[side][1].push(vn.x, vn.y, vn.z);
          }
        }
      }
    }

    if (solid && capPts.length > 2) {
      const center = capPts.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(capPts.length);
      const tangent = new THREE.Vector3(-line.n[1], line.n[0], 0);
      capPts.sort(
        (a, b) =>
          Math.atan2(a.z - center.z, a.clone().sub(center).dot(tangent)) -
          Math.atan2(b.z - center.z, b.clone().sub(center).dot(tangent))
      );
      capPts.forEach((p, i) => {
        const np = capPts[(i + 1) % capPts.length];
        for (const side of [0, 1]) {
          const s = side ? 1 : -1;
          for (const v of [center, p, np]) {
            halves[side][0].push(v.x, v.y, v.z);
            halves[side][1].push(nVec.x * s, nVec.y * s, 0);
          }
        }
      });
    }

    const flySide = line.n[1] > 0 || (Math.abs(line.n[1]) < 0.01 && mesh.position.x > 0) ? 0 : 1;
    for (const side of [0, 1]) {
      const arr = halves[side][0];
      if (!arr.length) continue;
      const g = new THREE.BufferGeometry();
      const fp = new Float32Array(arr);
      const c = new THREE.Vector3();
      for (let i = 0; i < fp.length; i += 3) {
        c.x += fp[i];
        c.y += fp[i + 1];
        c.z += fp[i + 2];
      }
      c.divideScalar(fp.length / 3);
      for (let i = 0; i < fp.length; i += 3) {
        fp[i] -= c.x;
        fp[i + 1] -= c.y;
        fp[i + 2] -= c.z;
      }
      g.setAttribute('position', new THREE.BufferAttribute(fp, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(halves[side][1]), 3));
      const m = new THREE.Mesh(g, mesh.material);
      m.position.copy(c);
      this.group.add(m);

      const flies = side === flySide;
      const tVec = new THREE.Vector3(line.n[1], -line.n[0], 0);
      if (tVec.y > 0) tVec.negate();
      const nDir = nVec.clone().multiplyScalar(side ? -1 : 1);
      this.parts.push({
        mesh: m,
        t: 0,
        hold: flies ? 0.1 : 1e9,
        y0: COUNTER_Y,
        v: flies ? tVec.multiplyScalar(1.2).addScaledVector(nDir, 0.9).add(new THREE.Vector3(Math.sign(mesh.position.x) * 0.5, 0, 0)) : nDir.multiplyScalar(0.12),
        w: flies ? new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, -Math.sign(nDir.x || 1) * (1 + Math.random() * 1.6)) : new THREE.Vector3(),
      });
    }
  }

  step(dt: number, cullZ: number): void {
    for (const p of this.parts) {
      p.t += dt;
      if (p.t < p.hold) continue;
      p.v.y -= 16 * dt;
      p.mesh.position.addScaledVector(p.v, dt);
      p.mesh.rotation.x += p.w.x * dt;
      p.mesh.rotation.y += p.w.y * dt;
      p.mesh.rotation.z += p.w.z * dt;
      if (Math.abs(p.mesh.position.x) < 4.6 && p.mesh.position.y < p.y0 + 0.28 && p.v.y < 0) {
        p.mesh.position.y = p.y0 + 0.28;
        if (p.v.y < -2) this.onClink(false);
        p.v.y *= -0.22;
        p.v.x *= 0.6;
        p.v.z *= 0.6;
        p.w.multiplyScalar(0.35);
      }
    }
    this.parts = this.parts.filter((p) => {
      if (p.mesh.position.y > -9 && p.mesh.position.z < cullZ) return true;
      p.mesh.removeFromParent();
      if ((p.mesh as THREE.Mesh).isMesh) (p.mesh as THREE.Mesh).geometry.dispose();
      return false;
    });
  }
}
