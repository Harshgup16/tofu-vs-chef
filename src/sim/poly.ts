export type Vec2 = [number, number];
export type Poly = Vec2[];

export interface CutLine {
  n: Vec2;
  d: number;
  deg: number;
  hand: number;
  edge: boolean;
}

export const BASE_AREA = 1.3;
export const FULL_SCORE = 10000;
export const MIN_CUT_AREA = 0.0013;
export const MAX_VERTS = 24;

export const snap = (x: number): number => Math.round(x * 65536) / 65536;
export const snapPoly = (p: Poly): Poly => p.map(([x, y]) => [snap(x), snap(y)]);
export const baseTofuPoly = (): Poly => [
  [-0.5, 0],
  [0.5, 0],
  [0.5, BASE_AREA],
  [-0.5, BASE_AREA],
];

export const polyMinX = (p: Poly): number => Math.min(...p.map((v) => v[0]));
export const polyMaxX = (p: Poly): number => Math.max(...p.map((v) => v[0]));
export const polyMinY = (p: Poly): number => Math.min(...p.map((v) => v[1]));
export const polyMaxY = (p: Poly): number => Math.max(...p.map((v) => v[1]));
export const shiftPoly = (p: Poly, dx: number, dy = 0): Poly => p.map(([x, y]) => [x + dx, y + dy]);

export function polyArea(p: Poly): number {
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

export function polyCentroid(p: Poly): Vec2 {
  let s = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const c = a[0] * b[1] - b[0] * a[1];
    s += c;
    cx += (a[0] + b[0]) * c;
    cy += (a[1] + b[1]) * c;
  }
  if (Math.abs(s) < 1e-12) return [0, 0];
  return [cx / (3 * s), cy / (3 * s)];
}

export function clipHalfPlane(p: Poly, n: Vec2, d: number): Poly {
  const out: Poly = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const da = a[0] * n[0] + a[1] * n[1] - d;
    const db = b[0] * n[0] + b[1] * n[1] - d;
    if (da >= 0) out.push(a);
    if (da * db < 0) {
      const t = da / (da - db);
      out.push([snap(a[0] + (b[0] - a[0]) * t), snap(a[1] + (b[1] - a[1]) * t)]);
    }
  }
  return out.filter((v, i) => {
    const next = out[(i + 1) % out.length];
    const dx = v[0] - next[0];
    const dy = v[1] - next[1];
    return dx * dx + dy * dy > 1e-8;
  });
}

export function lineIntersections(p: Poly, n: Vec2, d: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const da = a[0] * n[0] + a[1] * n[1] - d;
    const db = b[0] * n[0] + b[1] * n[1] - d;
    if (da === 0) out.push(a);
    if (da * db < 0) {
      const t = da / (da - db);
      out.push([snap(a[0] + (b[0] - a[0]) * t), snap(a[1] + (b[1] - a[1]) * t)]);
    }
  }
  return out;
}

export function simplifyPoly(p: Poly): Poly {
  let cur = p;
  while (cur.length > MAX_VERTS) {
    let worstIdx = 0;
    let worstArea = 9;
    for (let i = 0; i < cur.length; i++) {
      const prev = cur[(i + cur.length - 1) % cur.length];
      const curr = cur[i];
      const next = cur[(i + 1) % cur.length];
      const cross = Math.abs((curr[0] - prev[0]) * (next[1] - prev[1]) - (curr[1] - prev[1]) * (next[0] - prev[0]));
      if (curr[1] > 1e-4 && cross < worstArea) {
        worstArea = cross;
        worstIdx = i;
      }
    }
    cur = cur.filter((_, i) => i !== worstIdx);
  }
  return cur;
}

export interface SliceResult {
  keep: Poly;
  drop: Poly;
  share: number;
  a: Vec2;
  b: Vec2;
}

export function slicePoly(p: Poly, n: Vec2, d: number, minArea = MIN_CUT_AREA): SliceResult | null {
  const neg: Vec2 = [-n[0], -n[1]];
  const pos = clipHalfPlane(p, n, d);
  const negP = clipHalfPlane(p, neg, -d);
  if (pos.length < 3 || negP.length < 3) return null;
  const ap = polyArea(pos);
  const an = polyArea(negP);
  if (Math.min(ap, an) < minArea) return null;
  const hits = lineIntersections(p, n, d);
  if (hits.length < 2) return null;
  let a = hits[0];
  let b = hits[0];
  for (const h of hits) {
    const proj = h[1] * n[0] - h[0] * n[1];
    if (proj < a[1] * n[0] - a[0] * n[1]) a = h;
    if (proj > b[1] * n[0] - b[0] * n[1]) b = h;
  }
  return {
    drop: ap > an ? negP : pos,
    keep: ap > an ? pos : negP,
    share: Math.min(ap, an) / (ap + an),
    a,
    b,
  };
}

export const polyScore = (p: Poly): number => Math.floor((polyArea(p) / BASE_AREA) * FULL_SCORE + 1e-6);

export interface ReseatResult {
  poly: Poly;
  x: number;
  fall: number;
  rest: number;
}

export function reseatPoly(p: Poly): ReseatResult {
  const cx = snap((polyMinX(p) + polyMaxX(p)) / 2);
  const minY = polyMinY(p);
  const poly = snapPoly(simplifyPoly(shiftPoly(p, -cx, -minY)));
  return {
    poly,
    x: cx,
    fall: minY,
    rest: polyScore(poly),
  };
}

export function multiSlice(
  p: Poly,
  lines: CutLine[],
  netSpan?: [number, number]
): { keep: Poly; drops: { poly: Poly; line: number }[] } {
  let pieces: Poly[] = netSpan
    ? [
        clipHalfPlane(p, [-1, 0], -netSpan[0]),
        clipHalfPlane(clipHalfPlane(p, [1, 0], netSpan[0]), [-1, 0], -netSpan[1]),
        clipHalfPlane(p, [1, 0], netSpan[1]),
      ].filter((q) => q.length > 2 && polyArea(q) > 1e-5)
    : [p];

  const ordered = [...lines.filter((l) => l.n[0]), ...lines.filter((l) => !l.n[0])];
  for (const line of ordered) {
    pieces = pieces.flatMap((piece) => {
      if (netSpan && !line.n[0]) {
        const cx = polyCentroid(piece)[0];
        if (cx < netSpan[0] || cx > netSpan[1]) return [piece];
      }
      const res = slicePoly(piece, line.n, line.d, 1e-5);
      return res ? [res.keep, res.drop] : [piece];
    });
  }

  const scores = pieces.map((q) => reseatPoly(q).rest);
  const best = Math.max(...scores);
  const centroids = pieces.map(polyCentroid);
  let keepIdx = -1;
  centroids.forEach((c, i) => {
    if (scores[i] < best) return;
    const prev = keepIdx < 0 ? null : centroids[keepIdx];
    if (!prev || c[1] < prev[1] - 0.001 || (c[1] < prev[1] + 0.001 && c[0] < prev[0])) {
      keepIdx = i;
    }
  });

  const keep = pieces[keepIdx];
  const keepC = centroids[keepIdx];
  const outsideNet = (c: Vec2) => !!netSpan && (c[0] < netSpan[0] || c[0] > netSpan[1]);

  const drops: { poly: Poly; line: number }[] = [];
  pieces.forEach((piece, idx) => {
    if (idx === keepIdx) return;
    const pc = centroids[idx];
    let bestLine = 0;
    let bestDist = 99;
    lines.forEach((l, li) => {
      if (!l.n[0] && (outsideNet(pc) || outsideNet(keepC))) return;
      const d1 = pc[0] * l.n[0] + pc[1] * l.n[1] - l.d;
      const d2 = keepC[0] * l.n[0] + keepC[1] * l.n[1] - l.d;
      if (d1 * d2 < 0 && Math.abs(d2) < bestDist) {
        bestDist = Math.abs(d2);
        bestLine = li;
      }
    });
    drops.push({ poly: piece, line: bestLine });
  });

  return { keep, drops };
}

export function bottomHull(p: Poly): Poly {
  const left = p.reduce((a, b) => (b[0] < a[0] || (b[0] === a[0] && b[1] > a[1]) ? b : a));
  const right = p.reduce((a, b) => (b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? b : a));
  const out: Poly = [[left[0], 0], [right[0], 0]];
  let i = p.indexOf(right);
  for (let k = 0; k < p.length; k++, i++) {
    const v = p[i % p.length];
    if (v[1] > 1e-6) out.push(v);
    if (v === left) break;
  }
  return out;
}

export function solveOffsetForShare(p: Poly, n: Vec2, side: number, share: number): number {
  const dir: Vec2 = side > 0 ? n : [-n[0], -n[1]];
  const target = polyArea(p) * share;
  let lo = 99;
  let hi = -99;
  for (const v of p) {
    const proj = dir[0] * v[0] + dir[1] * v[1];
    if (proj < lo) lo = proj;
    if (proj > hi) hi = proj;
  }
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const clipped = clipHalfPlane(p, dir, mid);
    if (clipped.length > 2 && polyArea(clipped) > target) lo = mid;
    else hi = mid;
  }
  return (side * (lo + hi)) / 2;
}

export function polyMomentRadiusSq(p: Poly): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    const c = x0 * y1 - x1 * y0;
    num += c;
    den += c * (x0 * x0 + x0 * x1 + x1 * x1 + y0 * y0 + y0 * y1 + y1 * y1);
  }
  return num ? den / num / 6 : 0;
}

