import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TOFU_DEPTH } from '../math';
import {
  polyArea,
  polyCentroid,
  polyMomentRadiusSq,
  shiftPoly,
  type CutLine,
  type Poly,
} from '../sim/poly';

const BEVEL = 0.034;
const BEVEL_STEPS = 3;
const MAX_OUTLINE = 104;
const BEVEL_RING: [number, number, number][] = [
  [1, 0, 1],
  [0.5, 0.13, 0.86],
  [0.13, 0.5, 0.5],
  [0, 1, 0],
];
const GRAVITY = 17;
const PART_GAP = 0.04;
const BOARD_EDGE_DROP = 2.15;
const UP = new THREE.Vector3(0, 1, 0);

export function createTofuMaterial(map: THREE.Texture, normalMap: THREE.Texture): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    map,
    normalMap,
    roughness: 0.28,
    clearcoat: 0.94,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.15,
    specularIntensity: 0.72,
    color: new THREE.Color('#fbf4e6'),
  });
  mat.normalScale.set(0.45, 0.45);
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vHigh;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHigh = (modelMatrix * vec4(transformed, 1.0)).y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHigh;')
      .replace(
        '#include <lights_fragment_begin>',
        `#include <lights_fragment_begin>
        {
          vec3 warm = vec3(1.0, 0.84, 0.62);
          float f = pow(1.0 - saturate(dot(normal, geometryViewDir)), 2.2);
          #if NUM_DIR_LIGHTS > 0
            float w = dot(normal, directionalLights[0].direction);
            reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * warm * (smoothstep(-1.0, 0.5, w) * 0.10 + f * 0.03);
          #endif
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.0, 0.93, 0.80) * (0.17 + 0.38 * smoothstep(-0.1, 1.25, vHigh) + 0.12 * f + 0.10 * max(0.0, normal.y));
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.95, 0.48, 0.22) * 0.20 * exp(-max(vHigh, 0.0) * 3.2) * (1.0 - abs(normal.y));
        }`
      );
  };
  return mat;
}

export class TofuJelly {
  lean = 0;
  squash = 0;
  twist = 0;
  firm = 0;
  private vl = 0;
  private vs = 0;
  private vt = 0;
  private wasV = 0;
  uniforms = {
    jelly: { value: [0, 0, 0] },
    tall: { value: 1.3 },
  };

  bind(mat: THREE.MeshPhysicalMaterial): void {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev.call(mat, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec3 jelly; uniform float tall;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float jy = clamp(position.y / max(tall, 0.2), 0.0, 1.2);
          transformed.x *= 1.0 - jelly.y * 0.5 * (1.0 - abs(jy - 0.5));
          transformed.z *= 1.0 - jelly.y * 0.4;
          transformed.y *= 1.0 + jelly.y;
          transformed.x += jelly.x * jy * jy * tall * 0.62;
          float tw = jelly.z * jy;
          transformed.xz = mat2(cos(tw), -sin(tw), sin(tw), cos(tw)) * transformed.xz;`
        );
    };
    mat.customProgramCacheKey = () => 'tofu-jelly';
  }

  kick(dl: number, ds: number, dt = 0): void {
    this.vl += dl;
    this.vs += ds;
    this.vt += dt;
  }

  step(dt: number, dx: number, height: number, firmTarget = 0): void {
    const steps = Math.min(8, Math.max(1, Math.ceil(dt / 0.009)));
    const h = Math.min(dt, 0.07) / steps;
    const vx = dt > 0 ? dx / dt / 60 : 0;
    const accel = vx - this.wasV;
    this.wasV = vx;
    for (let i = 0; i < steps; i++) {
      this.vl += (-this.lean * 430 - this.vl * 8.5) * h - (accel / steps) * 34;
      this.vs += (-this.squash * 560 - this.vs * 8.5) * h;
      this.vt += (-this.twist * 380 - this.vt * 8) * h;
      this.lean += this.vl * h;
      this.squash += this.vs * h;
      this.twist += this.vt * h;
    }
    this.lean = Math.max(-0.34, Math.min(0.34, this.lean));
    this.squash = Math.max(-0.34, Math.min(0.34, this.squash));
    this.twist = Math.max(-0.5, Math.min(0.5, this.twist));
    this.firm += (firmTarget - this.firm) * Math.min(1, dt * 24);
    const soft = 1 - 0.85 * this.firm;
    this.uniforms.jelly.value[0] = this.lean * soft;
    this.uniforms.jelly.value[1] = this.squash;
    this.uniforms.jelly.value[2] = this.twist * soft;
    this.uniforms.tall.value = height;
  }

  still(): void {
    this.lean = this.squash = this.twist = this.vl = this.vs = this.vt = this.wasV = 0;
    this.uniforms.jelly.value[0] = 0;
    this.uniforms.jelly.value[1] = 0;
    this.uniforms.jelly.value[2] = 0;
  }
}

interface OutlinePt {
  x: number;
  y: number;
  nx: number;
  ny: number;
  l: number;
}

export class TofuSlab {
  group = new THREE.Group();
  mesh: THREE.Mesh;
  geo = new THREE.BufferGeometry();
  private pos: Float32Array;
  private nor: Float32Array;
  private uv: Float32Array;
  private line: OutlinePt[] = [];

  constructor(material: THREE.Material) {
    const maxV = MAX_OUTLINE * (BEVEL_RING.length * 2 + 2) + 2;
    this.pos = new Float32Array(maxV * 3);
    this.nor = new Float32Array(maxV * 3);
    this.uv = new Float32Array(maxV * 2);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(
      new THREE.BufferAttribute(new Uint16Array(MAX_OUTLINE * (BEVEL_RING.length * 2 + 2) * 6), 1).setUsage(
        THREE.DynamicDrawUsage
      )
    );
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  private buildOutline(poly: Poly): OutlinePt[] {
    const out = this.line;
    out.length = 0;
    let arc = 0;
    const clean = poly.filter((pt, i) => {
      const next = poly[(i + 1) % poly.length];
      return Math.abs(pt[0] - next[0]) + Math.abs(pt[1] - next[1]) > 1e-4;
    });
    for (let i = 0; i < clean.length && out.length < 100; i++) {
      const prev = clean[(i + clean.length - 1) % clean.length];
      const cur = clean[i];
      const next = clean[(i + 1) % clean.length];
      const e0x = cur[0] - prev[0];
      const e0y = cur[1] - prev[1];
      const e1x = next[0] - cur[0];
      const e1y = next[1] - cur[1];
      const l0 = Math.hypot(e0x, e0y);
      const l1 = Math.hypot(e1x, e1y);
      if (l0 < 1e-6 || l1 < 1e-6) continue;
      const n0x = e0y / l0;
      const n0y = -e0x / l0;
      const n1x = e1y / l1;
      const n1y = -e1x / l1;
      const dot = Math.max(-1, Math.min(1, n0x * n1x + n0y * n1y));
      const ang = Math.acos(dot);
      const t = Math.tan(ang / 2);
      const r = Math.min(BEVEL, (0.42 * Math.min(l0, l1)) / Math.max(0.05, t));
      const cx = cur[0] - n0x * r - (e0x / l0) * r * t;
      const cy = cur[1] - n0y * r - (e0y / l0) * r * t;
      const a0 = Math.atan2(n0y, n0x);
      let a1 = Math.atan2(n1y, n1x);
      if (a1 < a0) a1 += Math.PI * 2;
      const segs = ang > 0.25 ? BEVEL_STEPS : 1;
      for (let s = 0; s <= segs; s++) {
        const a = a0 + ((a1 - a0) * s) / segs;
        const nx = Math.cos(a);
        const ny = Math.sin(a);
        const x = cx + nx * r;
        const y = cy + ny * r;
        const last = out[out.length - 1];
        if (last) arc += Math.hypot(x - last.x, y - last.y);
        out.push({ x, y, nx, ny, l: arc });
      }
    }
    return out;
  }

  set(poly: Poly, inflate = 0): void {
    const out = this.buildOutline(poly);
    const n = out.length;
    if (n < 3) return;
    const hz = TOFU_DEPTH / 2 + inflate;
    const idx = this.geo.index!.array as Uint16Array;
    let vi = 0;
    let ii = 0;
    const pushV = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) => {
      this.pos[vi * 3] = x;
      this.pos[vi * 3 + 1] = y;
      this.pos[vi * 3 + 2] = z;
      this.nor[vi * 3] = nx;
      this.nor[vi * 3 + 1] = ny;
      this.nor[vi * 3 + 2] = nz;
      this.uv[vi * 2] = u;
      this.uv[vi * 2 + 1] = v;
      vi++;
    };

    let cx = 0;
    let cy = 0;
    for (const p of out) {
      cx += p.x / n;
      cy += p.y / n;
    }

    for (const side of [1, -1]) {
      const cIdx = vi;
      pushV(cx, cy, side * hz, 0, 0, side, cx / 1.3 + 0.5, cy / 1.3);
      for (const p of out) {
        pushV(p.x - p.nx * BEVEL, p.y - p.ny * BEVEL, side * hz, 0, 0, side, p.x / 1.3 + 0.5, p.y / 1.3);
      }
      for (let i = 0; i < n; i++) {
        const a = cIdx + 1 + i;
        const b = cIdx + 1 + ((i + 1) % n);
        idx[ii++] = cIdx;
        idx[ii++] = side > 0 ? a : b;
        idx[ii++] = side > 0 ? b : a;
      }
    }

    const addRing = (side: number, [off, zOff, nz]: [number, number, number]) => {
      const scaleN = Math.sqrt(Math.max(0, 1 - nz * nz));
      for (let i = 0; i <= n; i++) {
        const p = out[i % n];
        const x = p.x + p.nx * (inflate - BEVEL * off);
        const y = p.y + p.ny * (inflate - BEVEL * off);
        const z = side * (hz - BEVEL * zOff);
        const u = (i === n ? out[n - 1].l + 0.02 : p.l) / 1.3;
        pushV(x, y, z, p.nx * scaleN, p.ny * scaleN, side * nz, u, z / 1.3 + 0.3);
      }
    };

    const ringStart = vi;
    for (const r of BEVEL_RING) addRing(1, r);
    for (const r of [...BEVEL_RING].reverse()) addRing(-1, r);

    for (let r = 0; r < BEVEL_RING.length * 2 - 1; r++) {
      for (let i = 0; i < n; i++) {
        const a = ringStart + r * (n + 1) + i;
        const b = a + n + 1;
        idx[ii++] = a;
        idx[ii++] = b;
        idx[ii++] = a + 1;
        idx[ii++] = a + 1;
        idx[ii++] = b;
        idx[ii++] = b + 1;
      }
    }

    this.geo.setDrawRange(0, ii);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.geo.index!.needsUpdate = true;
  }

  free(): void {
    this.geo.dispose();
    this.group.removeFromParent();
  }
}

interface GuardState {
  x: number;
  y: number;
  z: number;
  a: number;
  n: [number, number];
  d: number;
  mx: number;
  my: number;
}

class FallingPiece {
  slab: TofuSlab;
  hinge = new THREE.Group();
  p: Poly;
  r2: number;
  a: number;
  w: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  t = 0;
  landed = -1;
  age = 0;
  flat = 0;
  lie = 0;
  twitch: number[];
  big: boolean;
  gone = false;
  jelly = 0;
  private rang = 0;
  private rangAt = -9;
  private touch = false;
  private calm = 0;
  private rest = false;
  private guard: GuardState | null;
  private bx = 0;
  private by = 0;
  private deep = 0;
  private hits = 0;
  private off = false;
  private onThud: (power: number, big: boolean) => void;

  constructor(
    poly: Poly,
    guard: GuardState,
    vel: { x: number; y: number; z: number; w: number },
    big: boolean,
    mat: THREE.Material,
    onThud: (power: number, big: boolean) => void
  ) {
    const [cx, cy] = polyCentroid(poly);
    this.big = big;
    this.onThud = onThud;
    this.p = shiftPoly(poly, -cx, -cy);
    this.slab = new TofuSlab(mat);
    this.slab.set(this.p);
    this.hinge.add(this.slab.group);
    const c = Math.cos(guard.a);
    const s = Math.sin(guard.a);
    const u = cx - guard.mx;
    this.a = guard.a;
    this.guard = guard;
    this.x = guard.x + guard.mx + u * c - cy * s;
    this.y = guard.y + u * s + cy * c;
    this.z = guard.z;
    this.vx = vel.x;
    this.vy = vel.y;
    this.vz = vel.z;
    this.w = vel.w;
    this.r2 = Math.max(0.012, polyArea(poly) * 0.17, polyMomentRadiusSq(this.p));
    this.twitch = big ? [0.06, 0.24, 0.42, 0.6] : [0.1, 0.34, 0.62];
  }

  step(dt: number, realDt: number, bodyX: number | null, bodyY: number): void {
    if (bodyX === null) this.guard = null;
    else {
      this.bx = bodyX;
      this.by = bodyY;
    }
    this.t += dt;
    this.age += realDt;
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / steps;
    this.touch = false;
    if (!this.rest) {
      for (let i = 0; i < steps; i++) this.tick(h);
    }

    if (this.landed >= 0) {
      const since = this.t - this.landed;
      while (this.twitch.length && since > this.twitch[0]) {
        const k = this.twitch.length / 4;
        this.twitch.shift();
        this.vy += (this.big ? 1.7 : 1.9) * (0.5 + k);
        this.w += (Math.random() - 0.5) * (this.big ? 1.6 : 9) * k;
        this.jelly = (this.big ? 0.24 : 0.16) * (0.4 + k);
      }
      if (!this.rest && !this.twitch.length && this.touch) {
        this.calm = this.vx * this.vx + this.vy * this.vy + this.r2 * this.w * this.w < 0.04 ? this.calm + dt : 0;
        if (this.calm > 0.2 || since > 3) {
          this.rest = true;
          this.vx = this.vy = this.w = 0;
        }
      }
      if (this.big) {
        if (since > 0.12 && since < 0.8) {
          this.z -= dt * 2.6 * Math.max(0, Math.sin((since - 0.12) * 14)) * (0.9 - since);
        }
        if (since > 0.55 || this.age > 0.9) {
          this.flat += dt * (3.4 + this.flat * 24);
          if (this.flat >= 1 && !this.lie) {
            this.lie = 1;
            if (this.age - this.rangAt >= 0.1) {
              this.rangAt = this.age;
              this.onThud(0.5, false);
            }
          }
        }
      }
    }

    if (this.vz) {
      this.z += this.vz * dt;
      if (this.landed >= 0) this.vz = this.vz < 0.05 ? 0 : this.vz * Math.exp(-dt * 5);
    }
    this.jelly *= Math.exp(-dt * 5);

    const osc = Math.sin(this.t * 46) * this.jelly;
    const flatAng = (Math.min(1, this.flat) * Math.PI) / 2;
    this.hinge.position.set(this.x, 0, this.z - TOFU_DEPTH / 2);
    this.hinge.rotation.x = -flatAng;
    this.slab.group.position.set(0, this.y, TOFU_DEPTH / 2);
    this.slab.group.rotation.z = this.a;
    this.slab.group.scale.set(
      1 - osc * 0.5,
      1 + osc,
      1 - 0.5 * Math.max(0, Math.min(1, this.flat * 1.6 - 0.6))
    );
    if (this.flat) this.slab.group.position.z = (TOFU_DEPTH / 2) * this.slab.group.scale.z;
    if (this.y < -9) this.gone = true;
  }

  private slide(g: GuardState): void {
    const [nx, ny] = g.n;
    const d = g.d + nx * (this.bx - g.mx) + ny * (this.by - g.my);
    const c = Math.cos(this.a);
    const s = Math.sin(this.a);
    let maxPen = 0;
    let rx = 0;
    let ry = 0;
    for (const [px, py] of this.p) {
      const ux = px * c - py * s;
      const uy = px * s + py * c;
      const pen = d - ((this.x + ux) * nx + (this.y + uy) * ny);
      if (pen > maxPen) {
        maxPen = pen;
        rx = ux;
        ry = uy;
      }
    }
    if (!maxPen) return;
    const flatPush = ny < -0.05 || this.landed >= 0;
    if (flatPush && Math.abs(nx) < 0.2) {
      this.vx += (Math.sign(this.x - this.bx) || 1) * 0.8;
      this.guard = null;
      return;
    }
    if (flatPush) this.x += (maxPen / nx) * 0.6;
    else {
      this.x += nx * maxPen;
      this.y += ny * maxPen;
    }
    const vn = this.vx * nx + this.vy * ny;
    const torque = rx * ny - ry * nx;
    if (vn < 0) {
      this.vx -= nx * vn;
      this.vy -= ny * vn;
    }
    this.w += Math.max(-1.5, Math.min(1.5, torque * maxPen * 60));
  }

  private knock(power: number): void {
    if (this.rang >= 4 || this.age - this.rangAt < 0.1 || (this.landed >= 0 && this.t - this.landed > 1.6)) return;
    this.rang++;
    this.rangAt = this.age;
    this.onThud(power, this.big);
  }

  private contact(rx: number, ry: number, floorLim: number): void {
    const wy = this.y + ry;
    if (wy > 0 || this.off || Math.abs(this.x + rx) > BOARD_EDGE_DROP + 1e-6 || wy < floorLim) return;
    this.hits++;
    this.deep = Math.max(this.deep, -wy);
    const vx = this.vx - this.w * ry;
    const vy = this.vy + this.w * rx;
    if (vy >= 0) return;
    const e = vy < -1.1 ? 0.3 : 0;
    const jn = (-(1 + e) * vy) / (1 + (rx * rx) / this.r2);
    const jt = Math.max(-0.5 * jn, Math.min(0.5 * jn, -vx / (1 + (ry * ry) / this.r2)));
    if (this.landed < 0 || vy < -2.2) {
      if (vy < -0.7) {
        this.knock(Math.min(1, -vy / 5));
        this.jelly = Math.max(this.jelly, 0.13);
      }
      if (this.landed < 0) this.landed = this.t;
    }
    this.vy += jn;
    this.w += (rx * jn) / this.r2;
    this.vx += jt;
    this.w -= (ry * jt) / this.r2;
  }

  private tick(h: number): void {
    if (this.guard) {
      if (this.t > 0.9 || Math.abs(this.z - this.guard.z) > 0.82) this.guard = null;
      else this.slide(this.guard);
    }
    this.vy -= GRAVITY * h;
    this.x += this.vx * h;
    this.y += this.vy * h;
    this.a += this.w * h;
    const c = Math.cos(this.a);
    const s = Math.sin(this.a);
    this.deep = 0;
    this.hits = 0;
    if (this.y < 0 && Math.abs(this.x) > BOARD_EDGE_DROP) this.off = true;
    for (const [px, py] of this.p) this.contact(px * c - py * s, px * s + py * c, -0.4);
    for (const edgeX of [-BOARD_EDGE_DROP, BOARD_EDGE_DROP]) {
      let minRy = 9;
      for (let i = 0; i < this.p.length; i++) {
        const [ax, ay] = this.p[i];
        const [bx, by] = this.p[(i + 1) % this.p.length];
        const wax = this.x + ax * c - ay * s;
        const wbx = this.x + bx * c - by * s;
        if ((wax - edgeX) * (wbx - edgeX) >= 0) continue;
        const t = (edgeX - wax) / (wbx - wax);
        const ray = ax * s + ay * c;
        minRy = Math.min(minRy, ray + (bx * s + by * c - ray) * t);
      }
      if (minRy < 9) this.contact(edgeX - this.x, minRy, -0.15);
    }
    this.y += this.deep * 0.5;
    if (this.hits) {
      this.w *= Math.exp(-h * (this.hits > 1 ? 9 : 2));
      this.vx *= Math.exp(-h * 4);
      this.touch = true;
      if (this.landed >= 0 && this.t - this.landed > 1.2) {
        const d = Math.exp(-h * 7);
        this.vx *= d;
        this.vy *= d;
        this.w *= d;
      }
    }
  }

  get depth(): number {
    return this.z;
  }
  get down(): boolean {
    return this.landed >= 0;
  }
  get shape(): Poly {
    return this.p;
  }

  room(out: { l: number; r: number; back: number; front: number }) {
    const c = Math.cos(this.a);
    const s = Math.sin(this.a);
    let minX = 99;
    let maxX = -99;
    let maxY = 0;
    for (const [px, py] of this.p) {
      const wx = this.x + px * c - py * s;
      const wy = this.y + px * s + py * c;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
    }
    out.l = minX;
    out.r = maxX;
    out.back = this.z - TOFU_DEPTH / 2 - maxY * Math.sin((Math.min(1, this.flat) * Math.PI) / 2);
    out.front = this.z + TOFU_DEPTH / 2;
    return out;
  }

  reseat(dx: number, dy: number): void {
    if (this.guard) {
      this.guard.mx += dx;
      this.guard.my += dy;
    }
  }

  shove(dx: number, dz: number): void {
    this.x += dx;
    this.z += dz;
  }

  free(): void {
    this.slab.free();
    this.hinge.removeFromParent();
  }
}

const MAX_DROPS = 300;
const MAX_CRUMBS = 60;
const MAX_SPOTS = 90;
const MAX_CUBES = 420;

export class TofuDebris {
  group = new THREE.Group();
  pieces: FallingPiece[] = [];
  private drops: THREE.InstancedMesh;
  private crumbs: THREE.InstancedMesh;
  private spots: THREE.InstancedMesh;
  private cubes: THREE.InstancedMesh;
  private dropState = Array.from({ length: MAX_DROPS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), s: 0, on: false }));
  private spotState = Array.from({ length: MAX_SPOTS }, () => ({ p: new THREE.Vector3(), s: 0, age: 9 }));
  private cubeState = Array.from({ length: MAX_CUBES }, () => ({
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    q: new THREE.Quaternion(),
    flat: new THREE.Quaternion(),
    w: new THREE.Vector3(),
    s: new THREE.Vector3(),
    rest: false,
    down: false,
  }));
  private cubeCount = 0;
  private di = 0;
  private si = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private k = new THREE.Vector3();
  private ra = { l: 0, r: 0, back: 0, front: 0 };
  private rb = { l: 0, r: 0, back: 0, front: 0 };
  private skin: THREE.Material;
  private onThud: (power: number, big: boolean) => void;

  constructor(skin: THREE.Material, onThud: (power: number, big: boolean) => void) {
    this.skin = skin;
    this.onThud = onThud;
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: '#dfe6e2',
      roughness: 0.04,
      ior: 1.333,
      envMapIntensity: 1.7,
      transparent: true,
      opacity: 0.55,
      specularIntensity: 1,
    });
    this.drops = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), waterMat, MAX_DROPS);
    this.crumbs = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: '#f3ead6', roughness: 0.5 }),
      MAX_CRUMBS
    );
    this.spots = new THREE.InstancedMesh(
      new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
      new THREE.MeshPhysicalMaterial({
        color: '#5a4632',
        roughness: 0.05,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        envMapIntensity: 1.2,
      }),
      MAX_SPOTS
    );
    this.cubes = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 2, 0.05), skin, MAX_CUBES);
    this.cubes.castShadow = true;
    this.cubes.receiveShadow = true;
    for (const m of [this.drops, this.crumbs, this.spots, this.cubes]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.clear();
  }

  clear(): void {
    this.pieces.forEach((p) => p.free());
    this.pieces.length = 0;
    this.cubeCount = 0;
    this.cubes.count = 0;
    this.cubes.visible = false;
    this.dropState.forEach((d) => {
      d.on = false;
      d.s = 0;
    });
    this.spotState.forEach((s) => {
      s.age = 9;
      s.s = 0;
    });
    this.write();
  }

  addPiece(poly: Poly, guard: GuardState, vel: { x: number; y: number; z: number; w: number }, big: boolean): void {
    const piece = new FallingPiece(poly, guard, vel, big, this.skin, this.onThud);
    this.pieces.push(piece);
    this.group.add(piece.hinge);
  }

  fall(poly: Poly, line: CutLine, share: number, ctx: { high: number; tilt: number; z: number; x: number; fall: number }): number {
    const c = polyCentroid(poly);
    const n = line.n;
    const side = Math.sign(n[0] * c[0] + n[1] * c[1] - line.d) || 1;
    const nx = n[0] * side;
    const ny = n[1] * side;
    const s = n[0] < 0 ? -1 : 1;
    const tx = n[1] * s;
    const ty = -n[0] * s;
    const big = share > 0.26;
    const up = Math.max(0, Math.min(1, ny * 2.2));
    const speedK = big ? 1 : 1.5;
    this.addPiece(
      poly,
      { x: 0, y: ctx.high, z: ctx.z + 0.03, a: ctx.tilt, n: [nx, ny], d: line.d * side, mx: ctx.x, my: ctx.fall },
      {
        x: nx * (1.1 - 0.55 * up) * speedK + tx * 1.7 * up,
        y: ty * 1.2 * up + (big ? 0.25 : 0.9) * (1 - up),
        z: (big ? 0.55 : 0.9) + Math.random() * 0.5,
        w: -nx * (big ? 1.15 : 2.6 + Math.random() * 2),
      },
      big
    );
    return nx;
  }

  reseat(dx: number, dy: number): void {
    for (const p of this.pieces) p.reseat(dx, dy);
  }

  dice(mainBody?: { poly: Poly; m: THREE.Matrix4 }): void {
    const all = this.pieces.map((p) => {
      p.slab.group.updateWorldMatrix(true, false);
      return { poly: p.shape, m: p.slab.group.matrixWorld.clone() };
    });
    if (mainBody) all.unshift(mainBody);
    const totalA = all.reduce((s, x) => s + polyArea(x.poly), 0);
    const cell = Math.max(0.2, Math.cbrt(((totalA * TOFU_DEPTH) / Math.max(40, MAX_CUBES - this.cubeCount)) * 1.15));
    const nz = Math.max(1, Math.round(TOFU_DEPTH / cell));
    const tmp = new THREE.Vector3();
    const origin = new THREE.Vector3();

    for (const { poly, m } of all) {
      const xs = poly.map((v) => v[0]);
      const ys = poly.map((v) => v[1]);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const nx = Math.max(1, Math.round((Math.max(...xs) - minX) / cell));
      const ny = Math.max(1, Math.round((Math.max(...ys) - minY) / cell));
      const dx = (Math.max(...xs) - minX) / nx;
      const dy = (Math.max(...ys) - minY) / ny;
      const inside = (px: number, py: number) =>
        poly.every((a, i) => {
          const b = poly[(i + 1) % poly.length];
          return (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]) >= -1e-6;
        });
      origin.setFromMatrixPosition(m);
      for (let ix = 0; ix < nx; ix++) {
        for (let iy = 0; iy < ny; iy++) {
          const px = minX + (ix + 0.5) * dx;
          const py = minY + (iy + 0.5) * dy;
          if (!inside(px, py)) continue;
          for (let iz = 0; iz < nz && this.cubeCount < MAX_CUBES; iz++) {
            const c = this.cubeState[this.cubeCount++];
            c.p.set(px, py, ((iz + 0.5) / nz) * TOFU_DEPTH - TOFU_DEPTH / 2).applyMatrix4(m);
            c.q.setFromRotationMatrix(m);
            c.s.setScalar(Math.min(dx, dy, TOFU_DEPTH / nz) * 0.93);
            const rel = tmp.copy(c.p).sub(origin);
            c.v.set(rel.x * 1.6 + (Math.random() - 0.5) * 1.5, 1.2 + Math.random() * 2.1 + c.p.y * 0.5, rel.z * 1.4 + (Math.random() - 0.5) * 1.6);
            c.w.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(9);
            c.flat.setFromAxisAngle(UP, Math.random() * Math.PI * 2);
            c.rest = false;
            c.down = false;
          }
        }
      }
    }
    this.pieces.forEach((p) => p.free());
    this.pieces.length = 0;
  }

  cell(poly: Poly, cx: number, high: number, z: number): boolean {
    const xs = poly.map((v) => v[0]);
    const ys = poly.map((v) => v[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const w = Math.max(...xs) - minX;
    const h = Math.max(...ys) - minY;
    if (polyArea(poly) < w * h * 0.97 || this.cubeCount + 2 > MAX_CUBES) return false;
    const mx = minX + w / 2;
    const my = minY + h / 2;
    const row = my / 0.42;
    for (let i = 0; i < 2; i++) {
      const c = this.cubeState[this.cubeCount++];
      const s = Math.sign(mx - cx) || (Math.random() < 0.5 ? -1 : 1);
      c.p.set(mx, my + high, z + ((i + 0.5) / 2) * TOFU_DEPTH - TOFU_DEPTH / 2);
      c.q.identity();
      c.s.set(w * 0.965, h * 0.965, (TOFU_DEPTH / 2) * 0.965);
      c.v.set(
        (mx - cx) * 1.5 + s * (0.35 + Math.random() * 0.9),
        0.5 + row * 0.55 + Math.random() * 1.1,
        0.7 + i * 0.9 + row * 0.75 + Math.random() * 0.7
      );
      c.w.set(Math.random() - 0.3, Math.random() - 0.5, -s * Math.random()).multiplyScalar(7);
      c.flat.setFromAxisAngle(UP, (Math.random() - 0.5) * 1.1);
      c.rest = false;
      c.down = false;
    }
    return true;
  }

  spray(a: [number, number], b: [number, number], n: [number, number], high: number, z: number, power: number): void {
    const count = Math.round(44 + power * 150);
    for (let i = 0; i < count; i++) {
      const d = this.dropState[(this.di = (this.di + 1) % MAX_DROPS)];
      const t = Math.random();
      const s = Math.random() < 0.5 ? 1 : -1;
      const spd = (1.2 + Math.random() * 4.6) * (0.55 + power * 0.6);
      d.on = true;
      d.s =
        this.di % 5
          ? (0.008 + Math.random() ** 3 * 0.034) * (0.85 + power * 0.4)
          : (0.01 + Math.random() ** 2 * 0.036) * (0.8 + power * 0.5);
      d.p.set(a[0] + (b[0] - a[0]) * t, high + a[1] + (b[1] - a[1]) * t, z + (Math.random() - 0.5) * TOFU_DEPTH);
      d.v.set(
        n[0] * s * spd + (Math.random() - 0.5) * 2,
        Math.abs(n[1]) * spd * 0.5 + 1.2 + Math.random() * 3.6 * (0.6 + power * 0.5),
        (Math.random() - 0.25) * 3.4
      );
    }
  }

  private rollCubes(dt: number): void {
    if (!this.cubeCount) return;
    let moved = false;
    for (let i = 0; i < this.cubeCount; i++) {
      const c = this.cubeState[i];
      if (!c.rest) {
        moved = true;
        c.v.y -= GRAVITY * dt;
        c.p.addScaledVector(c.v, dt);
        const floor = Math.abs(c.p.x) < BOARD_EDGE_DROP ? 0 : -0.43;
        if (c.p.y < floor + c.s.y / 2 && c.p.y > floor - 0.3) {
          c.p.y = floor + c.s.y / 2;
          c.down = true;
          c.v.y = c.v.y < -1.2 ? -c.v.y * 0.28 : 0;
          c.v.x *= 0.62;
          c.v.z *= 0.62;
          if (!c.v.y && Math.hypot(c.v.x, c.v.z) < 0.06 && c.q.angleTo(c.flat) < 0.02) {
            c.rest = true;
            c.q.copy(c.flat);
          }
        }
        if (c.down) c.q.slerp(c.flat, 1 - Math.exp(-dt * 16));
        else {
          this.q.set((c.w.x * dt) / 2, (c.w.y * dt) / 2, (c.w.z * dt) / 2, 1).normalize();
          c.q.premultiply(this.q);
        }
      }
      this.cubes.setMatrixAt(i, this.m.compose(c.p, c.q, c.s));
    }
    this.cubes.count = this.cubeCount;
    this.cubes.visible = true;
    if (moved) this.cubes.instanceMatrix.needsUpdate = true;
  }

  private part(dt: number, bodyBox: { l: number; r: number; back: number; front: number } | null): void {
    const n = this.pieces.length;
    for (let i = 0; i < n; i++) {
      const pa = this.pieces[i];
      if (!pa.down) continue;
      pa.room(this.ra);
      for (let j = i + 1; j <= n; j++) {
        const rb = j < n ? this.pieces[j].room(this.rb) : bodyBox;
        if (!rb) continue;
        const ox = Math.min(this.ra.r, rb.r) - Math.max(this.ra.l, rb.l);
        const oz = rb.front - this.ra.back;
        if (ox < -0.04 || oz < -0.04 || this.ra.front < rb.back) continue;
        const dir = this.ra.l + this.ra.r < rb.l + rb.r ? -1 : 1;
        const pushX = j < n && ox < oz * 0.8 && (dir > 0 ? this.ra.r : -this.ra.l) + ox + PART_GAP < BOARD_EDGE_DROP - 0.15;
        const amt = Math.min(pushX ? ox + PART_GAP : oz + PART_GAP, 1) * (1 - Math.exp(-dt * 14));
        if (amt > 0) {
          pa.shove(pushX ? dir * amt : 0, pushX ? 0 : amt);
          pa.room(this.ra);
        }
      }
    }
  }

  step(dt: number, cullZ: number, realDt: number, spot: { x: number; l: number; r: number; back: number; front: number } | null, bodyY = 0): void {
    for (const p of this.pieces) p.step(dt, realDt, spot ? spot.x : null, bodyY);
    this.part(dt, spot);
    this.pieces = this.pieces.filter((p) => (p.gone || p.depth > cullZ + 1 ? (p.free(), false) : true));
    for (const d of this.dropState) {
      if (!d.on) continue;
      d.v.y -= GRAVITY * dt;
      d.p.addScaledVector(d.v, dt);
      if (d.p.y < 0.01 && Math.abs(d.p.x) < BOARD_EDGE_DROP) {
        d.on = false;
        const s = this.spotState[(this.si = (this.si + 1) % MAX_SPOTS)];
        s.p.set(d.p.x, 0.006 + this.si * 6e-5, d.p.z);
        s.s = d.s * (1.3 + Math.random() * 1.2);
        s.age = 0;
      } else if (d.p.y < -6) d.on = false;
    }
    for (const s of this.spotState) s.age += dt;
    this.rollCubes(dt);
    this.write();
  }

  private write(): void {
    let nd = 0;
    let nc = 0;
    let ns = 0;
    this.dropState.forEach((d, i) => {
      if (!d.on) return;
      if (i % 5 === 0) {
        this.crumbs.setMatrixAt(
          nc++,
          this.m.compose(
            d.p,
            this.q.set(Math.sin(i + d.p.y * 5), Math.cos(i), Math.sin(d.p.x * 6 + i), 0.6).normalize(),
            this.k.setScalar(d.s)
          )
        );
        return;
      }
      const spd = d.v.length();
      if (spd > 0.01) this.q.setFromUnitVectors(UP, this.k.copy(d.v).divideScalar(spd));
      else this.q.identity();
      this.drops.setMatrixAt(nd++, this.m.compose(d.p, this.q, this.k.set(d.s, d.s * (1 + Math.min(0.9, spd * 0.1)), d.s)));
    });
    this.q.identity();
    for (const s of this.spotState) {
      const sc = s.s * Math.min(1, s.age * 14) * Math.max(0, 1 - Math.max(0, s.age - 3.5) / 1.5);
      if (sc > 0) this.spots.setMatrixAt(ns++, this.m.compose(s.p, this.q, this.k.set(sc, 1, sc)));
    }
    for (const [m, count] of [
      [this.drops, nd],
      [this.crumbs, nc],
      [this.spots, ns],
    ] as [THREE.InstancedMesh, number][]) {
      m.count = count;
      m.visible = count > 0;
      if (count) m.instanceMatrix.needsUpdate = true;
    }
  }
}

