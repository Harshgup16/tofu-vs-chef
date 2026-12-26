import * as THREE from 'three';

/**
 * Solid modelling helper inspired by ChetasLua/three-swords/src/build.js.
 * Builds bevelled slabs, faceted stones, sharp ridges, and smooth/hard lofts
 * while packing per-vertex `dat = vec4(partID + jitter, edgeFlag, u, v)`
 * so shaders can add bright rubbed edge wear and crevice grime automatically.
 */
export class Solid {
  p: number[] = [];
  n: number[] = [];
  d: number[] = [];
  ao: number[] = [];
  private k = 0;
  private u = 0;
  part = 0;

  next(): number {
    this.k++;
    this.u = (((this.k * 37) % 89) + 1) / 100;
    return this.u;
  }

  private pushV(
    pos: [number, number, number],
    nor: [number, number, number],
    dat: [number, number, number],
    aoVal = 1.0
  ) {
    this.p.push(pos[0], pos[1], pos[2]);
    this.n.push(nor[0], nor[1], nor[2]);
    this.d.push(this.part, dat[0], dat[1], dat[2]);
    this.ao.push(aoVal);
  }

  tri(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    na: [number, number, number],
    nb: [number, number, number],
    nc: [number, number, number],
    da: [number, number, number],
    db: [number, number, number],
    dc: [number, number, number],
    aoA = 1,
    aoB = 1,
    aoC = 1
  ) {
    this.pushV(a, na, da, aoA);
    this.pushV(b, nb, db, aoB);
    this.pushV(c, nc, dc, aoC);
  }

  flat(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    hint: [number, number, number] | null = null,
    aos: [number, number, number] = [1, 1, 1]
  ) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) return;
    nx /= l; ny /= l; nz /= l;
    let bb = b, cc = c, dd = d, aa = aos;
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      bb = c; cc = b;
      dd = [d[0], d[2], d[1]];
      aa = [aos[0], aos[2], aos[1]];
      nx = -nx; ny = -ny; nz = -nz;
    }
    const nn: [number, number, number] = [nx, ny, nz];
    this.tri(a, bb, cc, nn, nn, nn, dd[0], dd[1], dd[2], aa[0], aa[1], aa[2]);
  }

  quad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    e: [number, number, number],
    d: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    hint: [number, number, number] | null = null,
    aos: [number, number, number, number] = [1, 1, 1, 1]
  ) {
    this.flat(a, b, c, [d[0], d[1], d[2]], hint, [aos[0], aos[1], aos[2]]);
    this.flat(a, c, e, [d[0], d[2], d[3]], hint, [aos[0], aos[2], aos[3]]);
  }

  /** Loft closed cross-section rings with optional smooth/hard crease normals & edge flags */
  loft(
    part: number,
    secs: [number, number, number][][],
    opts: {
      smooth?: boolean;
      caps?: boolean;
      edge?: number[];
      aoRings?: number[];
      closed?: boolean;
      uCoords?: number[];
    } = {}
  ) {
    const { smooth = false, caps = true, edge = null, aoRings = null, closed = true, uCoords = null } = opts;
    this.next();
    this.part = part + this.u;
    const n = secs.length;
    const m = secs[0].length;
    const centers = secs.map((s) => {
      const c: [number, number, number] = [0, 0, 0];
      for (const p of s) {
        c[0] += p[0] / m;
        c[1] += p[1] / m;
        c[2] += p[2] / m;
      }
      return c;
    });

    let N: [number, number, number][][] | null = null;
    if (smooth) {
      N = secs.map((s, i) =>
        s.map((p, k) => {
          const a = s[(k - 1 + m) % m];
          const b = s[(k + 1) % m];
          const A = secs[Math.max(0, i - 1)][k];
          const B = secs[Math.min(n - 1, i + 1)][k];
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
          const vx = B[0] - A[0], vy = B[1] - A[1], vz = B[2] - A[2];
          let cx = uy * vz - uz * vy;
          let cy = uz * vx - ux * vz;
          let cz = ux * vy - uy * vx;
          const l = Math.hypot(cx, cy, cz) || 1;
          const ox = p[0] - centers[i][0];
          const oy = p[1] - centers[i][1];
          const oz = p[2] - centers[i][2];
          const sgn = cx * ox + cy * oy + cz * oz < 0 ? -1 : 1;
          return [(cx * sgn) / l, (cy * sgn) / l, (cz * sgn) / l];
        })
      );
    }

    const M = closed ? m : m - 1;
    for (let i = 0; i < n - 1; i++) {
      const ao0 = aoRings ? aoRings[i] : 1;
      const ao1 = aoRings ? aoRings[i + 1] : 1;
      const v0 = i / (n - 1);
      const v1 = (i + 1) / (n - 1);
      for (let k = 0; k < M; k++) {
        const k2 = (k + 1) % m;
        const a = secs[i][k], b = secs[i][k2], c = secs[i + 1][k2], d = secs[i + 1][k];
        const e0 = edge ? edge[k] : 0;
        const e1 = edge ? edge[k2] : 0;
        const u0 = uCoords ? uCoords[k] : k / m;
        const u1 = uCoords ? uCoords[k2] : (k + 1) / m;
        const D: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] = [
          [e0, u0, v0],
          [e1, u1, v0],
          [e1, u1, v1],
          [e0, u0, v1],
        ];
        const hint: [number, number, number] = [
          (a[0] + b[0] + c[0] + d[0]) / 4 - (centers[i][0] + centers[i + 1][0]) / 2,
          (a[1] + b[1] + c[1] + d[1]) / 4 - (centers[i][1] + centers[i + 1][1]) / 2,
          (a[2] + b[2] + c[2] + d[2]) / 4 - (centers[i][2] + centers[i + 1][2]) / 2,
        ];
        if (N) {
          const na = N[i][k], nb = N[i][k2], nc = N[i + 1][k2], nd = N[i + 1][k];
          const fx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
          const fy = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
          const fz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
          if (fx * hint[0] + fy * hint[1] + fz * hint[2] >= 0) {
            this.tri(a, b, c, na, nb, nc, D[0], D[1], D[2], ao0, ao0, ao1);
            this.tri(a, c, d, na, nc, nd, D[0], D[2], D[3], ao0, ao1, ao1);
          } else {
            this.tri(a, c, b, na, nc, nb, D[0], D[2], D[1], ao0, ao1, ao0);
            this.tri(a, d, c, na, nd, nc, D[0], D[3], D[2], ao0, ao1, ao1);
          }
        } else {
          this.quad(a, b, c, d, D, hint, [ao0, ao0, ao1, ao1]);
        }
      }
    }

    if (caps) {
      for (const [i, j] of [
        [0, 1],
        [n - 1, n - 2],
      ]) {
        const hint: [number, number, number] = [
          centers[i][0] - centers[j][0],
          centers[i][1] - centers[j][1],
          centers[i][2] - centers[j][2],
        ];
        const aov = aoRings ? aoRings[i] : 0.92;
        for (let k = 0; k < m; k++) {
          this.flat(secs[i][k], secs[i][(k + 1) % m], centers[i], [[1, 0, 0], [1, 0, 0], [0, 0.5, 0.5]], hint, [aov, aov, aov]);
        }
      }
    }
  }

  done(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('dat', new THREE.Float32BufferAttribute(this.d, 4));
    g.setAttribute('ao', new THREE.Float32BufferAttribute(this.ao, 1));
    g.computeBoundingSphere();
    return g;
  }
}

