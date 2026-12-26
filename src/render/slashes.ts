import * as THREE from 'three';
import { CHEF_Z, clamp, ease, lerp } from '../math';
import { NET_CELL } from '../sim/chefs';
import type { Wave } from '../sim/engine';
import type { CutLine } from '../sim/poly';

const LINE_TOP_Y = 7.2;
const LINE_BOT_Y = -0.02;
const MAX_LINES = 160;
const SPAWN_Z = CHEF_Z + 4.4;
const HIDDEN_DELAY = 5;

const lineX = (l: CutLine, y: number): number => (l.d - l.n[1] * y) / l.n[0];

class ScreenLineBatch {
  mesh: THREE.Mesh;
  private p = new Float32Array(MAX_LINES * 4 * 3);
  private q = new Float32Array(MAX_LINES * 4 * 3);
  private s = new Float32Array(MAX_LINES * 4 * 4);
  private c = new Float32Array(MAX_LINES * 4 * 4);
  private count = 0;
  uniforms = { size: { value: [1, 1] } };

  constructor(depthTest: boolean) {
    const geo = new THREE.BufferGeometry();
    const idx: number[] = [];
    for (let i = 0; i < MAX_LINES; i++) {
      const b = i * 4;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('other', new THREE.BufferAttribute(this.q, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('side', new THREE.BufferAttribute(this.s, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('tint', new THREE.BufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);

    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec3 other;
          attribute vec4 side, tint;
          uniform vec2 size;
          varying vec4 vt;
          varying vec3 vs;
          void main() {
            vec4 a = projectionMatrix * viewMatrix * vec4(position, 1.0);
            vec4 b = projectionMatrix * viewMatrix * vec4(other, 1.0);
            if (b.w < 0.1) b = mix(a, b, (a.w - 0.1) / max(1e-4, a.w - b.w));
            if (a.w < 0.1) a = mix(b, a, (b.w - 0.1) / max(1e-4, b.w - a.w));
            vec2 d = (b.xy / b.w - a.xy / a.w) * size * side.z;
            float l = length(d);
            d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
            gl_Position = a;
            gl_Position.xy += vec2(-d.y, d.x) * side.x * side.y / size * 2.0 * a.w;
            vt = tint;
            vs = vec3(side.x, side.w, l);
          }`,
        fragmentShader: /* glsl */ `
          varying vec4 vt;
          varying vec3 vs;
          void main() {
            float x = min(1.0, abs(vs.x));
            float core = 1.0 - smoothstep(0.10, 0.34, x);
            float halo = pow(max(0.0, 1.0 - x), 2.4);
            float e = smoothstep(0.0, 0.10, vs.y) * (1.0 - smoothstep(0.90, 1.0, vs.y));
            gl_FragColor = vec4((vt.rgb * halo * 0.55 + mix(vt.rgb, vec3(1.0), 0.55) * core * 1.6) * vt.a * e, 1.0);
          }`,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  begin(): void {
    this.count = 0;
  }

  add(a: THREE.Vector3, b: THREE.Vector3, width: number, rgb: number[], alpha: number): void {
    if (this.count >= MAX_LINES || alpha <= 0.002) return;
    const base = this.count++ * 4;
    for (let o = 0; o < 2; o++) {
      for (let s = 0; s < 2; s++) {
        const vi = base + o * 2 + s;
        const p = o ? b : a;
        const q = o ? a : b;
        p.toArray(this.p, vi * 3);
        q.toArray(this.q, vi * 3);
        this.s.set([s ? 1 : -1, width, o ? -1 : 1, o], vi * 4);
        this.c.set([rgb[0], rgb[1], rgb[2], alpha], vi * 4);
      }
    }
  }

  end(): void {
    const geo = this.mesh.geometry;
    geo.setDrawRange(0, this.count * 6);
    this.mesh.visible = this.count > 0;
    if (this.count) {
      geo.attributes.position.needsUpdate = true;
      geo.attributes.other.needsUpdate = true;
      geo.attributes.side.needsUpdate = true;
      geo.attributes.tint.needsUpdate = true;
    }
  }
}

const COL_HOT = [2.6, 0.16, 0.05];
const COL_FLASH = [3.2, 2.5, 2.1];
const COL_DIM = [1.1, 0.06, 0.03];
const COL_IAI = [1.5, 1.7, 1.9];
const COL_COOL = [0.55, 0.8, 1.15];

interface ActiveWave {
  w: Wave;
  done: number;
  lit: boolean;
}

export class SlashRenderer {
  group = new THREE.Group();
  edge = 2.1;
  private over = new ScreenLineBatch(false);
  private inside = new ScreenLineBatch(true);
  private blades: THREE.Mesh;
  private bu = {
    o: { value: new Float32Array(64) },
    k: { value: new Float32Array(16) },
  };
  private list: ActiveWave[] = [];
  private scars: { line: CutLine; z0: number; z1: number; t: number }[] = [];
  private glows: { a: [number, number]; b: [number, number]; z: number; t: number }[] = [];
  private sparks: { p: THREE.Vector3; v: THREE.Vector3; t: number; len: number }[] = [];
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private reach = new THREE.Vector3();

  constructor() {
    this.group.add(this.inside.mesh, this.over.mesh);

    const pos: number[] = [];
    const ids: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < 16; i++) {
      const start = pos.length / 3;
      for (let s = 0; s <= 14; s++) {
        for (const v of [0, 1]) {
          pos.push(s / 14, v, 0);
          ids.push(i);
        }
      }
      for (let s = 0; s < 14; s++) {
        const b = start + s * 2;
        idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('id', new THREE.BufferAttribute(new Float32Array(ids), 1));
    geo.setIndex(idx);
    this.blades = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: this.bu,
        vertexShader: /* glsl */ `
          attribute float id;
          uniform vec4 o[16];
          uniform float k[16];
          varying vec2 vu;
          varying float vk;
          void main() {
            int i = int(id + 0.5);
            vec4 q = o[i];
            float y = mix(-0.3, ${LINE_TOP_Y.toFixed(1)}, position.x);
            float bow = 1.0 - pow(abs(position.x * 2.0 - 1.0), 2.0);
            float z = q.w + (bow - 0.66) * 1.6 - position.y * (1.1 + bow * 2.8);
            vec3 w = vec3((q.z - q.y * y) / q.x, y, z);
            vu = vec2(position.x, position.y);
            vk = k[i];
            gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vu;
          varying float vk;
          void main() {
            float y = clamp(1.0 - vu.y, 0.0, 1.0);
            float e = pow(y, 14.0) * 1.5 + y * y * y * 0.10;
            float s = smoothstep(0.0, 0.14, vu.x) * (1.0 - smoothstep(0.62, 1.0, vu.x));
            gl_FragColor = vec4(vec3(1.1, 1.3, 1.5) * e * s * vk, 1.0);
          }`,
      })
    );
    this.blades.frustumCulled = false;
    this.blades.renderOrder = 4;
    this.group.add(this.blades);
  }

  clear(): void {
    this.list.length = this.scars.length = this.glows.length = this.sparks.length = 0;
  }

  quiet(): void {
    this.list = this.list.filter((x) => x.done > 0);
  }

  size(w: number, h: number): void {
    this.inside.uniforms.size.value = [w, h];
    this.over.uniforms.size.value = [w, h];
  }

  add(w: Wave): void {
    this.list.push({ w, done: 0, lit: false });
  }

  glow(a: [number, number], b: [number, number], z: number): void {
    this.glows.push({ a, b, z, t: 0 });
  }

  land(w: Wave, z: number): void {
    const entry = this.list.find((x) => x.w === w);
    if (entry) entry.done = 1e-6;
    for (const l of w.lines) {
      if (!l.n[0]) continue;
      if (this.scars.length > 26) this.scars.shift();
      this.scars.push({ line: l, z0: w.hidden ? z : z - 3, z1: z + 9, t: 0 });
    }
  }

  step(dt: number, tick: number, tofuZ: number, thin: number, calm = false): void {
    const { a, b, over, inside } = this;
    over.begin();
    inside.begin();
    let bladeN = 0;
    const bo = this.bu.o.value;
    const bk = this.bu.k.value;

    const addAir = (l: CutLine, z: number, width: number, rgb: number[], alpha: number, topY = LINE_TOP_Y) => {
      a.set(lineX(l, LINE_BOT_Y), LINE_BOT_Y, z);
      b.set(lineX(l, topY), topY, z);
      over.add(a, b, width * thin, rgb, alpha);
    };

    const addBlade = (l: CutLine, z: number, k: number) => {
      if (bladeN < 16 && k > 0.01) {
        bo.set([l.n[0], l.n[1], l.d, z], bladeN * 4);
        bk[bladeN++] = k;
      }
    };

    const addNet = (batch: ScreenLineBatch, net: { span: [number, number]; cols: number }, z: number, width: number, rgb: number[], alpha: number, edgeMul: number) => {
      const [lo, hi] = net.span;
      const top = 5 * NET_CELL;
      for (let i = 0; i <= net.cols; i++) {
        const x = lo + i * NET_CELL;
        const m = i === 0 || i === net.cols ? edgeMul : 1;
        a.set(x, LINE_BOT_Y, z);
        b.set(x, top, z);
        batch.add(a, b, width * m * thin, rgb, alpha * Math.min(1, m));
      }
      for (let r = 1; r <= 5; r++) {
        a.set(lo, r * NET_CELL, z);
        b.set(hi, r * NET_CELL, z);
        batch.add(a, b, width * (r === 5 ? edgeMul : 1) * thin, rgb, alpha);
      }
    };

    const mixFlash = (rgb: number[], t: number) => rgb.map((v, i) => v + (COL_FLASH[i] - v) * t);

    for (const item of this.list) {
      const w = item.w;
      const age = tick - w.at;
      const left = w.due - tick;
      const p = clamp(age / (w.due - w.at));
      const isDone = item.done > 0;
      if (isDone) item.done = item.done < 1e-5 ? 1e-5 : Math.max(item.done + dt, (tick - w.due) / 60);
      const curve = ease.in(p) * 0.15 + p * 0.85;
      const curZ = isDone ? tofuZ + item.done * 62 : SPAWN_Z + (tofuZ - SPAWN_Z) * curve;
      const doneAlpha = isDone ? Math.max(0, 1 - item.done / 0.14) * (calm ? 0.5 : 1) : 1;

      if (w.look === 'iai') {
        const lastShow = w.at + (w.show?.at(-1) ?? 0);
        const charge = clamp((tick - lastShow) / Math.max(1, w.due - lastShow));
        const hasBeat = !!w.beat;
        w.lines.forEach((l, i) => {
          const dtShow = age - (w.show?.[i] ?? (hasBeat ? i * 0.3 : 0));
          if (dtShow < 0) return;
          const fadeK = w.fade ? clamp(1 - (dtShow - w.fade + 5) / 5) : 1;
          const flashK = clamp(1 - dtShow / 6);
          const bx = lineX(l, 0);
          if (isDone) {
            addAir(l, tofuZ, 17, COL_FLASH, doneAlpha);
            if (item.done < 0.25) addBlade(l, tofuZ + item.done * 30, Math.max(0, 1 - item.done / 0.12) * 0.7);
          } else {
            addAir(
              l,
              tofuZ,
              (hasBeat && !l.edge ? 3.2 : 4.4) + 13 * flashK + 3 * charge ** 4,
              mixFlash(COL_IAI, flashK),
              fadeK * ((hasBeat && !l.edge ? 0.42 : 0.62) + 0.5 * flashK + 0.45 * charge ** 4)
            );
            if (dtShow < 6) addBlade(l, SPAWN_Z + (tofuZ + 3 - SPAWN_Z) * clamp(dtShow / 4), 0.95 * (1 - dtShow / 7));
            if (Math.abs(bx) < this.edge) {
              a.set(bx, 0.015, -30.35);
              b.set(bx, 0.015, tofuZ + 7);
              inside.add(a, b, (3 + 5 * flashK) * thin, COL_IAI, fadeK * (0.34 + 0.5 * flashK));
            }
          }
        });
        continue;
      }

      if (w.net) {
        const nz = isDone ? tofuZ + item.done * 40 : curZ;
        if (isDone && doneAlpha > 0) addNet(over, w.net, tofuZ, 9, COL_FLASH, doneAlpha * 1.1, 1.7);
        if (!isDone || item.done < 0.12) {
          const nAlpha = isDone ? 1 - item.done / 0.12 : 1;
          for (let r = 0; r < (calm ? 1 : 3); r++) {
            addNet(inside, w.net, nz - r * (1.1 + p * 1.6), lerp(3.4, 6, p), COL_IAI, nAlpha * (0.5 + p * 0.45) * [1, 0.42, 0.18][r], 1.3);
          }
        }
        if (!isDone) {
          for (let i = 0; i <= w.net.cols; i++) {
            const x = w.net.span[0] + i * NET_CELL;
            const isEdge = i === 0 || i === w.net.cols;
            if (Math.abs(x) < this.edge) {
              a.set(x, 0.015, Math.max(SPAWN_Z - 0.5, curZ - 9));
              b.set(x, 0.015, curZ);
              inside.add(a, b, (isEdge ? 6 : 3) * thin, COL_HOT, isEdge ? 0.8 : 0.35);
            }
          }
        }
        continue;
      }

      if (w.hidden) {
        for (const l of w.lines) {
          const bx = lineX(l, 0);
          const sinceFlash = age - HIDDEN_DELAY;
          if (sinceFlash >= 0 && !isDone) {
            if (!item.lit) {
              item.lit = true;
              for (let s = 0; s < 16; s++) {
                this.sparks.push({
                  p: new THREE.Vector3(bx, 0.05, -29.15),
                  v: new THREE.Vector3((Math.random() - 0.5) * 5, 2 + Math.random() * 6, 1 + Math.random() * 5),
                  t: 0,
                  len: 0.1 + Math.random() * 0.16,
                });
              }
            }
            const flash = clamp(1 - sinceFlash / 10);
            if (flash > 0) {
              addAir(l, -29.15, 10 + 16 * flash, COL_IAI, flash * 1.5, 5.4);
              addAir(l, -29.15, 34 * flash, COL_IAI, flash * 0.35, 5.4);
            }
          }
          if (isDone) addAir(l, tofuZ, 17, COL_FLASH, doneAlpha);
          else if (left <= 7) {
            const k = 1 - left / 7;
            addAir(l, tofuZ, 7 + 12 * k, mixFlash(COL_IAI, k), 0.3 + 0.9 * k);
          }
          if (isDone ? item.done < 0.25 : left <= 7) {
            addBlade(l, curZ, isDone ? Math.max(0, 1 - item.done / 0.09) * 0.6 : 0.9);
          }
        }
        continue;
      }

      const isBeat = !!w.beat;
      const isFan = w.beat?.kind === '*';
      const stepBlade = isFan ? Math.ceil(w.lines.length / 12) : 1;

      w.lines.forEach((l, i) => {
        const isEdge = !isFan || l.edge;
        const beatFade = isBeat ? clamp(1 - (left - 5) / (isFan ? 34 : 19)) : 1;
        const near = clamp(1 - left / (isBeat ? 6 : 8));
        if (doneAlpha > 0) {
          const intro = clamp(isEdge ? (age + 1) / 3 : (age - 1 - i * 0.25) / 3);
          const nearK = isFan && !isEdge ? near * 0.4 : near;
          let alpha = intro * doneAlpha * (isBeat ? lerp(0.2, 1, beatFade * beatFade) : 1);
          let width = (isEdge ? (isBeat ? 9 + 6 * beatFade : 15) : isFan ? 10 : 8) * (1 + nearK * 0.35);
          let rgb = mixFlash(isEdge ? COL_HOT : COL_DIM, nearK);
          if (isDone) {
            rgb = COL_FLASH;
            if (isBeat) alpha *= isEdge ? 0.8 : 0.45;
            width *= 0.9;
          }
          if (isDone || isBeat) addAir(l, tofuZ, width, rgb, alpha);
          const bx = lineX(l, 0);
          if (!isDone && Math.abs(bx) < this.edge && (!isBeat || left < 16)) {
            a.set(bx, 0.015, Math.max(SPAWN_Z - 0.5, curZ - (isBeat ? 5 : 9)));
            b.set(bx, 0.015, curZ);
            inside.add(a, b, (isEdge ? 7 : 4) * thin, rgb, (isBeat ? 0.55 : 0.8) * (isEdge ? 1 : 0.6));
          }
        }
        if ((isDone ? item.done < 0.25 : !isBeat || left < 22) && (i % stepBlade === 0 || l.edge)) {
          addBlade(
            l,
            curZ,
            (isDone ? Math.max(0, 1 - item.done / 0.09) * 0.6 : isBeat ? 0.15 + p * p * 0.95 : 0.5 + p * 0.5) *
              (isFan ? 0.55 : isBeat ? 0.8 : 1)
          );
        }
      });
    }

    this.blades.geometry.setDrawRange(0, bladeN * 84);
    this.blades.visible = bladeN > 0;
    this.list = this.list.filter((x) => x.done < 0.3);

    for (const s of this.scars) {
      s.t += dt;
      const bx = lineX(s.line, 0);
      if (Math.abs(bx) < this.edge) {
        a.set(bx, 0.012, Math.max(-30.65, s.z0));
        b.set(bx, 0.012, s.z1);
        inside.add(a, b, 3.2 * thin, COL_HOT, 0.5 * Math.max(0, 1 - s.t / 0.9) ** 2);
      }
    }
    this.scars = this.scars.filter((s) => s.t < 0.9);

    for (const g of this.glows) {
      g.t += dt;
      const k = 1 - g.t / 0.16;
      if (k > 0) {
        a.set(g.a[0], g.a[1], g.z + 0.43);
        b.set(g.b[0], g.b[1], g.z + 0.43);
        this.reach.copy(b).sub(a).multiplyScalar(0.16);
        a.sub(this.reach);
        b.add(this.reach);
        over.add(a, b, (6 + 10 * k) * thin, COL_FLASH, k * 1.5);
      }
    }
    this.glows = this.glows.filter((g) => g.t < 0.16);

    for (const sp of this.sparks) {
      sp.t += dt;
      sp.v.y -= 15 * dt;
      sp.p.addScaledVector(sp.v, dt);
      const k = 1 - sp.t / sp.len;
      if (k > 0 && sp.p.y > -0.6) {
        b.copy(sp.p).addScaledVector(sp.v, -0.035);
        inside.add(b, sp.p, 3.4 * thin, COL_COOL, k * 1.6);
      }
    }
    this.sparks = this.sparks.filter((sp) => sp.t < sp.len);

    over.end();
    inside.end();
  }
}

export { SPAWN_Z };

