import { BOARD_PLAY_HALF, createRng, INPUT_SCALE, TOFU_MAX_X, TOTAL_TICKS } from '../math';
import {
  ANGLE_NORMALS,
  ANGLE_SETS,
  buildChefPlan,
  CHEF_DEFS,
  CLAW_CELL,
  NET_CELL,
  pickHand,
  type BeatSpec,
  type PlanItem,
  type ZoneSpec,
} from './chefs';
import {
  baseTofuPoly,
  bottomHull,
  clipHalfPlane,
  FULL_SCORE,
  multiSlice,
  polyArea,
  polyMaxX,
  polyMaxY,
  polyMinX,
  reseatPoly,
  shiftPoly,
  slicePoly,
  solveOffsetForShare,
  type CutLine,
  type Poly,
  type SliceResult,
} from './poly';

type Range = [number, number];

export interface WaveNet {
  span: [number, number];
  cols: number;
}

export interface Wave {
  lines: CutLine[];
  net: WaveNet | null;
  zone: number;
  at: number;
  due: number;
  react: number;
  hidden: boolean;
  gap: number;
  room: number;
  no: number;
  beat: BeatSpec | null;
  look?: string;
  tell?: number;
  show?: number[];
  fade?: number;
  ghosts?: CutLine[];
}

export interface ZoneStats {
  waves: number;
  lines: number;
  hits: number;
  hurt: number;
}

export type SimEvent =
  | { type: 'zone'; zone: number }
  | { type: 'wave'; wave: Wave }
  | {
      type: 'land';
      wave: Wave;
      parts: { line: CutLine; cut: SliceResult }[];
      drops: { poly: Poly; line: CutLine; share: number }[];
      left: number;
      lost: number;
      fall: number;
      slip: number;
    }
  | { type: 'goal'; left: number }
  | { type: 'soup'; left: number; cm: number };

const PAD_NORMAL = 0.05;
const PAD_TIGHT = 0.02;

function intersectRanges(a: Range[], b: Range[]): Range[] {
  return a
    .flatMap(([a0, a1]) => b.map(([b0, b1]) => [Math.max(a0, b0), Math.min(a1, b1)] as Range))
    .filter(([l, r]) => l <= r + 1e-9);
}

function projectRange(p: Poly, line: CutLine): Range {
  let lo = 99;
  let hi = -99;
  for (const v of p) {
    const dot = line.n[0] * v[0] + line.n[1] * v[1];
    if (dot < lo) lo = dot;
    if (dot > hi) hi = dot;
  }
  return [(line.d - hi) / line.n[0], (line.d - lo) / line.n[0]];
}

function avoidLine(p: Poly, line: CutLine, limits: Range, pad: number): Range[] {
  const [lo, hi] = projectRange(p, line);
  return (
    [
      [limits[0], Math.min(limits[1], lo - pad)],
      [Math.max(limits[0], hi + pad), limits[1]],
    ] as Range[]
  ).filter(([a, b]) => a <= b + 1e-9);
}

function safeRangesForWave(
  p: Poly,
  w: Pick<Wave, 'lines' | 'net'>,
  limits: Range,
  pad: number
): Range[] {
  if (w.net) {
    const lo = w.net.span[0] - polyMaxX(p) - pad;
    const hi = w.net.span[1] - polyMinX(p) + pad;
    return (
      [
        [limits[0], Math.min(limits[1], lo)],
        [Math.max(limits[0], hi), limits[1]],
      ] as Range[]
    ).filter(([a, b]) => a <= b + 1e-9);
  }
  let safe: Range[] = [[limits[0], limits[1]]];
  for (const line of w.lines) {
    safe = intersectRanges(safe, avoidLine(p, line, limits, pad));
  }
  return safe;
}

const expandRanges = (ranges: Range[], delta: number): Range[] =>
  ranges.map(([a, b]) => [a - delta, b + delta]);

function subtractRanges(from: Range[], cuts: Range[]): Range[] {
  let cur = from;
  for (const [c0, c1] of cuts) {
    cur = cur
      .flatMap(([a, b]) => [
        [a, Math.min(b, c0)] as Range,
        [Math.max(a, c1), b] as Range,
      ])
      .filter(([a, b]) => b - a > 1e-7);
  }
  return cur;
}

function closestInRanges(ranges: Range[], target: number): number | null {
  let best: number | null = null;
  for (const [a, b] of ranges) {
    const v = Math.max(a, Math.min(b, target));
    if (best === null || Math.abs(v - target) < Math.abs(best - target)) {
      best = v;
    }
  }
  return best;
}

function backPropagate(waves: { due: number }[], perWave: Range[][], maxStep: number, out?: Range[][]): Range[] {
  let i = waves.length - 1;
  let cur = perWave[i];
  if (out) out[i] = cur;
  for (i--; i >= 0; i--) {
    const travel = maxStep * (waves[i + 1].due - waves[i].due);
    cur = intersectRanges(perWave[i], expandRanges(cur, travel));
    if (out) out[i] = cur;
  }
  return cur;
}

export class RunSim {
  x = 0;
  goal = 0;
  poly: Poly = baseTofuPoly();
  left = FULL_SCORE;
  waves: Wave[] = [];
  over = false;
  won = false;
  tick: number;
  zone = -1;
  count: ZoneStats[] = Array.from({ length: 6 }, () => ({ waves: 0, lines: 0, hits: 0, hurt: 0 }));
  order: number;
  from: number;
  chef: number;
  zones: ZoneSpec[];
  plan: PlanItem[];
  private past: number[] = [0];
  private turn = 0;
  private wall = 0;
  private lastX = 0;
  private trail: number[] = [0];
  private guess: { due: number; x: number }[] = [];
  private trust = 0;
  private roll: () => number;
  private way = 1;
  private no = 0;
  private shape: Poly | null = null;
  private edge: Range = [-1.5, 1.5];
  private low: Poly = this.poly;
  private kept: Map<Pick<Wave, 'lines' | 'net'>, Range[]>[] = [0, 1, 2, 3].map(() => new Map());

  constructor(order: number, fromZone = 0, chefIdx = 0) {
    this.order = order;
    this.from = fromZone;
    this.chef = chefIdx;
    this.zones = CHEF_DEFS[chefIdx].zones;
    this.tick = fromZone * 600;
    this.roll = createRng(order);
    this.plan = buildChefPlan(chefIdx, fromZone);
  }

  get limits(): Range {
    if (this.shape !== this.poly) {
      this.shape = this.poly;
      const hull = bottomHull(this.poly);
      this.edge = [-BOARD_PLAY_HALF - polyMinX(this.poly), BOARD_PLAY_HALF - polyMaxX(this.poly)];
      this.low = hull.length && polyArea(hull) > polyArea(this.poly) + 0.002 ? hull : this.poly;
      for (const m of this.kept) m.clear();
    }
    return this.edge;
  }

  private free(w: Pick<Wave, 'lines' | 'net'>, useLow = false, tight = false): Range[] {
    const lim = this.limits;
    const p = useLow ? this.low : this.poly;
    const cache = this.kept[(p === this.poly ? 0 : 1) + (tight ? 2 : 0)];
    let cached = cache.get(w);
    if (!cached) {
      cached = safeRangesForWave(p, w, lim, tight ? PAD_TIGHT : PAD_NORMAL);
      cache.set(w, cached);
    }
    return cached;
  }

  get cm(): number {
    return (this.tick / 60) * 5;
  }

  get next() {
    const p = this.plan[0];
    if (!p) return null;
    return {
      wait: p.at - this.tick,
      zone: p.zone,
      hand: p.beat ? p.beat.hand : pickHand(p, this.zones),
      last: p.beat?.kind === '*',
      net: p.net,
      look: p.look,
    };
  }

  get hits(): number {
    return this.count.reduce((s, c) => s + c.hits, 0);
  }

  get speed(): number {
    return this.past.reduce((s, v) => s + v, 0) / this.past.length;
  }

  step(moveInput = 0): SimEvent[] {
    if (this.over) return [];
    const events: SimEvent[] = [];
    this.tick++;

    const z = Math.min(5, Math.floor((this.tick - 1) / 600));
    if (z !== this.zone) {
      this.zone = z;
      events.push({ type: 'zone', zone: z });
    }

    const [minX, maxX] = this.limits;
    const q = Math.round(moveInput);
    const nextGoal = this.goal + q / INPUT_SCALE;
    this.goal = Math.max(minX, Math.min(maxX, nextGoal));
    if (q !== 0) {
      this.turn = Math.sign(q);
      this.wall = nextGoal <= minX ? -1 : nextGoal >= maxX ? 1 : 0;
    }

    const prevX = this.x;
    this.x += Math.max(-0.075, Math.min(TOFU_MAX_X / 60, this.goal - this.x));
    this.past.push(this.x - prevX);
    if (this.past.length > 12) this.past.shift();
    this.trail.push(this.x);

    while (this.guess.length && this.guess[0].due <= this.tick) {
      const g = this.guess.shift()!;
      this.trust += ((Math.abs(g.x - this.x) < 0.45 ? 1 : 0) - this.trust) * 0.3;
    }

    while (this.waves.length && this.waves[0].due <= this.tick) {
      this.land(this.waves.shift()!, events);
      if (this.over) return events;
    }

    while (this.plan.length && this.plan[0].at <= this.tick) {
      this.spawnWave(events, this.plan.shift()!);
    }

    if (this.tick >= TOTAL_TICKS) {
      this.over = true;
      this.won = true;
      events.push({ type: 'goal', left: this.left });
    }

    return events;
  }

  ahead(alpha: number): number {
    if (this.over) return this.x;
    return this.x + alpha * Math.max(-0.075, Math.min(TOFU_MAX_X / 60, this.goal - this.x));
  }

  private habit(lookAhead: number): number | null {
    const tr = this.trail;
    const end = tr.length - 1;
    let bestErr = 0.5;
    let bestIdx = -1;
    const start = Math.max(0, end + 1 - 420) + 24;
    for (let i = end - lookAhead; i >= start; i--) {
      const err =
        Math.abs(tr[i] - tr[end]) +
        Math.abs(tr[i - 8] - tr[end - 8]) +
        Math.abs(tr[i - 24] - tr[end - 24]) * 0.7;
      if (err < bestErr - 1e-6) {
        bestErr = err;
        bestIdx = i;
      }
    }
    return bestIdx < 0 ? null : tr[bestIdx + lookAhead];
  }

  private walkSafe(waves: Wave[], maxStep: number): number {
    if (!waves.length) return this.x;
    const perOut: Range[][] = [];
    backPropagate(waves, waves.map((w) => this.free(w)), maxStep, perOut);
    let pos = this.x;
    let curTick = this.tick;
    for (let i = 0; i < waves.length; i++) {
      const target = closestInRanges(perOut[i], pos);
      const travel = maxStep * (waves[i].due - curTick);
      curTick = waves[i].due;
      if (target !== null) pos += Math.max(-travel, Math.min(travel, target - pos));
    }
    return pos;
  }

  private aim(item: PlanItem, predicted: number | null): number {
    const r = this.roll();
    const [minX, maxX] = this.limits;
    const reach = item.z.reach;
    const h = this.habit(reach);
    const useHabit = h !== null && r < this.trust * 1.3 - 0.25;
    if (h !== null) this.guess.push({ due: item.due, x: h });
    const target =
      predicted ??
      Math.max(
        minX,
        Math.min(maxX, useHabit ? h! : r < 0.62 ? this.x : r < 0.82 ? this.x + this.speed * reach * 0.7 : this.lastX)
      );
    this.lastX = this.x;
    return target;
  }

  private spawnWave(events: SimEvent[], item: PlanItem): void {
    const { zone, due, z } = item;
    const [minX, maxX] = this.limits;
    const maxStep = (TOFU_MAX_X * z.use) / 60;
    const reactTick = this.tick + z.react;
    const refPoly = item.beat || item.pair >= 0 ? this.low : this.poly;
    const active = this.waves;
    const later = active.filter((w) => w.due > reactTick);
    const dxGoal = this.goal - this.x;
    const lastV = this.past[this.past.length - 1];
    const dir = Math.abs(dxGoal) > 1e-6 ? Math.sign(dxGoal) : Math.abs(lastV) > 1e-6 ? Math.sign(lastV) : this.wall;
    const stepFull = TOFU_MAX_X / 60;
    const reachDist = stepFull * z.react;
    const turning = dir !== 0 && this.turn === -dir;
    const goalDist = Math.min(reachDist, Math.abs(dxGoal));
    const maxMove = (side: number, mode: number) =>
      later.length || mode === 2 ? reachDist : mode === 1 ? (side === dir ? goalDist : reachDist) : side === dir ? reachDist : 0;

    const prevLast = this.lastX;
    const targetX = item.beat ? 0 : this.aim(item, !item.net && active.length ? this.walkSafe(active, maxStep) : null);

    const tryMode = (mode: number): { lines: CutLine[]; net?: WaveNet | null; gap: number } | null => {
      let lo = this.x - maxMove(-1, mode);
      let hi = this.x + maxMove(1, mode);
      if (active.length && !later.length) {
        const safe = closestInRanges(backPropagate(active, active.map((w) => this.free(w)), maxStep), this.x) ?? this.x;
        const proj = safe + Math.sign(safe - this.x) * stepFull * (reactTick - active[active.length - 1].due);
        lo = Math.min(lo, proj);
        hi = Math.max(hi, proj);
      }
      const reachWin: Range = [Math.max(minX, lo) - 1e-5, Math.min(maxX, hi) + 1e-5];
      const insertAt = later.filter((w) => w.due <= due).length;
      const merged: { due: number }[] = [...later.slice(0, insertAt), { due }, ...later.slice(insertAt)];
      const dtLater = maxStep * ((later.length ? later[0].due : due) - reactTick);
      const dtMerged = maxStep * (merged[0].due - reactTick);

      const makeCheck = (useLow: boolean, tight: boolean) => {
        let baseRanges: Range[][] = [];
        let windowNow: Range[] | null = null;
        const pad = tight ? PAD_TIGHT : PAD_NORMAL;
        const checkPoly = useLow ? refPoly : this.poly;
        return (lines: CutLine[], net: WaveNet | null): boolean => {
          if (!windowNow) {
            baseRanges = later.map((w) => this.free(w, useLow, tight));
            windowNow = later.length
              ? intersectRanges(expandRanges(backPropagate(later, baseRanges, maxStep), dtLater), [reachWin])
              : [reachWin];
            baseRanges.splice(insertAt, 0, []);
          }
          baseRanges[insertAt] = safeRangesForWave(checkPoly, { lines, net }, [minX, maxX], pad);
          return subtractRanges(windowNow, expandRanges(backPropagate(merged, baseRanges, maxStep), dtMerged)).length === 0;
        };
      };

      const lows = refPoly === this.poly ? [false] : [false, true];
      const checks = [...lows.map((l) => makeCheck(l, false)), ...(later.length ? lows.map((l) => makeCheck(l, true)) : [])];
      const valid = (lines: CutLine[], net: WaveNet | null = null): boolean => checks.every((fn) => fn(lines, net));

      if (item.beat) {
        return this.planWild(refPoly, item.beat, item.z, this.walkSafe(active.filter((w) => w.due < due), maxStep), valid);
      }
      if (item.net) {
        return this.planMesh(refPoly, item, reachWin, maxStep * (due - reactTick), valid, targetX);
      }
      return this.planCalm(refPoly, item, reachWin, maxStep * (due - reactTick), valid, targetX);
    };

    let res = tryMode(turning || this.chef ? 2 : 0);
    for (let i = 0; !res && this.chef && i < 6; i++) res = tryMode(2);

    if (!res && item.look === 'claw') {
      const zBase = this.zones[zone];
      const extra = due - this.tick - zBase.reach;
      if (extra > 0) {
        if (this.guess[this.guess.length - 1]?.due === due) this.guess.pop();
        this.lastX = prevLast;
        this.spawnWave(events, {
          ...item,
          look: 'bare',
          net: false,
          n: 1,
          ghosts: 2,
          tell: extra,
          z: { ...z, react: extra + zBase.react },
        });
        return;
      }
    }

    if (!res && (turning || this.chef)) {
      if (turning) res = tryMode(1);
      if (!res) res = tryMode(0);
    }
    if (!res) return;

    const wave: Wave = {
      lines: res.lines,
      net: res.net ?? null,
      zone,
      at: this.tick,
      due,
      react: z.react,
      hidden: item.hidden,
      gap: res.gap,
      room: z.room,
      no: this.no++,
      beat: item.beat,
    };
    if (item.look) {
      wave.look = item.look;
      wave.tell = item.tell ?? 0;
      if (item.show) wave.show = item.show;
      if (item.fade) wave.fade = item.fade;
      if (item.ghosts) wave.ghosts = this.makeGhosts(item.ghosts, res.gap);
    }

    this.waves.push(wave);
    this.waves.sort((a, b) => a.due - b.due);
    if (active.length > 1) {
      wave.gap = this.walkSafe(this.waves.filter((w) => w.due <= due), maxStep);
    }
    events.push({ type: 'wave', wave });
  }

  private pickLean(angles: number[], sign: number, prefer: number): number {
    const aspect = polyMaxY(this.poly) / Math.max(0.05, polyMaxX(this.poly) - polyMinX(this.poly));
    const list =
      sign === prefer
        ? angles
        : angles.filter((a) => Math.abs(ANGLE_NORMALS[90 + a][0]) >= aspect * Math.abs(ANGLE_NORMALS[90 + a][1]));
    return list.length ? 90 + sign * list[Math.floor(this.roll() * list.length)] : 90;
  }

  private pickSlant(angles: number[], hand: number, prefer: number): number {
    const sign = this.roll() < 0.65 ? prefer : hand ? -1 : 1;
    const deg = this.pickLean(angles, sign, prefer);
    return deg === 90 && !angles.includes(0) ? this.pickLean(angles, prefer, prefer) : deg;
  }

  private through(
    ref: Poly,
    targetX: number,
    deg: number,
    hand: number,
    side: number,
    share: number,
    bound: number | null,
    edge = true
  ): CutLine {
    const n = ANGLE_NORMALS[deg];
    let d = solveOffsetForShare(this.poly, n, -side, share) + n[0] * targetX;
    if (bound !== null) {
      const [lo, hi] = projectRange(ref, { n, d, deg, hand, edge });
      const over = side > 0 ? hi - bound : bound - lo;
      if (over > 0) d -= side * over * n[0];
    }
    return { n, d, deg, hand, edge };
  }

  private beside(ref: Poly, atX: number, deg: number, hand: number, side: number, edge: boolean): CutLine {
    const n = ANGLE_NORMALS[deg];
    const [lo, hi] = projectRange(ref, { n, d: 0, deg, hand, edge });
    return { n, d: (atX - (side > 0 ? lo : hi)) * n[0], deg, hand, edge };
  }

  private makeGhosts(count: number, gap: number): CutLine[] {
    const [minX, maxX] = this.limits;
    const out: CutLine[] = [];
    for (let i = 0; i < count; i++) {
      const x = i ? minX + (maxX - minX) * this.roll() : gap + (this.roll() - 0.5) * 0.3;
      const deg = 90 + ANGLE_SETS.calm[Math.floor(this.roll() * ANGLE_SETS.calm.length)] * (this.roll() < 0.5 ? 1 : -1);
      out.push({
        n: ANGLE_NORMALS[deg],
        d: ANGLE_NORMALS[deg][0] * x + ANGLE_NORMALS[deg][1] * polyMaxY(this.poly) * 0.5,
        deg,
        hand: i % 2,
        edge: false,
      });
    }
    return out;
  }

  private planCalm(
    ref: Poly,
    item: PlanItem,
    reachWin: Range,
    maxMove: number,
    valid: (lines: CutLine[]) => boolean,
    targetX: number
  ): { lines: CutLine[]; gap: number } | null {
    const z = item.z;
    const [minX, maxX] = this.limits;
    const span = intersectRanges([[reachWin[1] - maxMove, reachWin[0] + maxMove]], [[minX, maxX]]);
    const dStep = (TOFU_MAX_X * z.reach) / 60;
    const futX = this.x + Math.max(-dStep, Math.min(dStep, this.goal - this.x));

    if (item.zone === 3 && !item.k && item.hidden) {
      for (const side of futX > 0 ? [1, -1] : [-1, 1]) {
        const lines = [this.beside(ref, futX - side * 0.3, 90, pickHand(item, this.zones), -side, true)];
        if (valid(lines)) return { lines, gap: futX };
      }
    }

    const buckets = Array.from({ length: 12 }, (_, i) => minX + ((maxX - minX) * (i + 0.5)) / 12);
    const farBuckets = buckets.filter((x) => Math.abs(x - targetX) > z.far * 0.25);
    const startIdx = Math.floor(this.roll() * Math.max(1, farBuckets.length));
    const fallbackOrder = [
      ...farBuckets.slice(startIdx),
      ...farBuckets.slice(0, startIdx),
      ...buckets.filter((x) => Math.abs(x - targetX) <= z.far * 0.25),
    ];

    for (let attempt = 0; attempt < 64; attempt++) {
      const base = span.length ? span : ([[minX, maxX]] as Range[]);
      const far = z.far * (attempt < 12 ? 1 : attempt < 24 ? 0.6 : 0.25);
      const exclude: Range[] = [[targetX - far, targetX + far]];
      const c1 = subtractRanges(base, exclude);
      const c2 = c1.length ? c1 : subtractRanges([[minX, maxX]], exclude);
      const pool = c2.length ? c2 : base;
      let pick = this.roll() * pool.reduce((s, [a, b]) => s + (b - a), 0);
      let gap = pool[0][0];
      for (const [a, b] of pool) {
        const len = b - a;
        if (pick <= len) {
          gap = a + pick;
          break;
        }
        pick -= len;
        gap = b;
      }
      if (attempt >= 40) gap = fallbackOrder[(attempt - 40) % 12];

      const lines =
        item.look === 'trio'
          ? this.layTrio(ref, item, targetX, gap, attempt)
          : this.layLines(
              ref,
              item,
              item.hidden ? 1 : (item.n ?? this.zones[item.zone].lines[item.k % this.zones[item.zone].lines.length]),
              targetX,
              gap,
              attempt >= 52
            );
      if (valid(lines)) return { lines, gap };
    }
    return null;
  }

  private layLines(ref: Poly, item: PlanItem, count: number, targetX: number, gap: number, forceStraight = false): CutLine[] {
    const z = item.z;
    const lines: CutLine[] = [];
    const dir = gap > targetX ? 1 : -1;
    const [minX, maxX] = this.limits;
    const room = z.room;
    const h0 = pickHand(item, this.zones);
    const h1 = this.zones[item.zone].two ? 1 - h0 : 0;
    const slantHidden = item.hidden && item.pair < 0 && (item.zone === 4 || item.k > 2) && this.roll() < 0.7;

    const getDeg = (hand: number, prefer: number) =>
      forceStraight
        ? 90
        : item.hidden
          ? slantHidden
            ? this.pickLean(ANGLE_SETS.dark, -prefer, prefer)
            : 90
          : this.pickSlant(ANGLE_SETS.calm, hand, prefer);

    const getShare = () => z.cut[0] + this.roll() * (z.cut[1] - z.cut[0]);
    const width = maxX - minX;
    const bounce = (((this.x - minX + this.speed * z.reach) % (2 * width)) + 2 * width) % (2 * width);
    const bounceX = minX + (bounce > width ? 2 * width - bounce : bounce);

    const addCut = (atX: number, hand: number, isEdge = false) => {
      const side = atX < gap ? 1 : -1;
      const share = getShare();
      const make = (deg: number) => this.through(ref, atX, deg, hand, side, share, gap - side * room, isEdge);
      let line = make(getDeg(hand, -side));
      if (slantHidden && (line.d / line.n[0] - atX) * side > -0.05) line = make(90);
      lines.push(line);
    };

    for (let i = 0; i < count; i++) {
      if (i === 0) addCut(targetX, h0, true);
      else if (i === 1 && this.roll() < z.gate) lines.push(this.beside(ref, gap + dir * room, getDeg(h1, dir), h1, dir, true));
      else addCut(i === 1 ? targetX : this.roll() < 0.5 ? bounceX : minX + width * this.roll(), h1);
    }
    return lines;
  }

  private layTrio(ref: Poly, item: PlanItem, targetX: number, gap: number, attempt: number): CutLine[] {
    const z = item.z;
    const dir = gap > targetX ? 1 : -1;
    const h0 = pickHand(item, this.zones);
    const h1 = 1 - h0;
    const [lo, hi] = projectRange(ref, { n: ANGLE_NORMALS[90], d: 0, deg: 90, hand: 0, edge: true });
    const spanW = hi - lo;
    const slack = (item.slack ?? 0.2) * (attempt < 20 ? 1 : attempt < 40 ? 1.5 : 2.2);
    const baseAngle = attempt >= 52 ? 0 : ANGLE_SETS.calm[Math.floor(this.roll() * ANGLE_SETS.calm.length)] * (attempt < 26 ? 1 : 0.5);
    const angle = Math.round(baseAngle / 5) * 5;

    if (item.cross && angle) {
      return [
        this.beside(ref, gap - z.room - slack / 2, 90 + angle, 1, -1, true),
        this.beside(ref, gap + z.room + slack / 2, 90 - angle, 0, 1, true),
        this.beside(ref, gap - dir * (spanW * 0.9 + z.room + slack + this.roll() * 0.3), 90, h0, -dir, false),
      ];
    }
    const deg = 90 + (this.roll() < 0.5 ? angle : -angle);
    const first = this.beside(ref, gap - dir * z.room, deg, h0, -dir, true);
    const shift = Math.max(0.42 * spanW, Math.min(1.15, Math.abs(gap - targetX) * (0.55 + this.roll() * 0.4)));
    return [
      first,
      this.beside(ref, gap + dir * (z.room + slack), deg, h1, dir, true),
      { ...first, d: first.d - dir * shift * first.n[0], edge: false, hand: h0 },
    ];
  }

  private planMesh(
    ref: Poly,
    item: PlanItem,
    reachWin: Range,
    maxMove: number,
    valid: (lines: CutLine[], net: WaveNet) => boolean,
    targetX: number
  ): { lines: CutLine[]; net: WaveNet; gap: number } | null {
    const limits = this.limits;
    const span = intersectRanges([[reachWin[1] - maxMove, reachWin[0] + maxMove]], [[limits[0], limits[1]]]);
    const isClaw = item.look === 'claw';
    const step = isClaw ? CLAW_CELL : NET_CELL;

    const tryNet = (cols: number, center: number) => {
      const half = (cols * step) / 2;
      const net: WaveNet = { span: [center - half, center + half], cols };
      const gap = closestInRanges(intersectRanges(safeRangesForWave(ref, { lines: [], net }, limits, item.z.room), span), targetX);
      if (gap === null || !valid([], net)) return null;
      const lines: CutLine[] = [];
      for (let i = 0; i <= cols; i++) {
        lines.push({ n: ANGLE_NORMALS[90], d: center - half + i * step, deg: 90, hand: i % 2, edge: i === 0 || i === cols });
      }
      if (!isClaw) {
        for (let i = 1; i <= 5; i++) {
          lines.push({ n: [0, 1], d: i * step, deg: 0, hand: i % 2, edge: i === 5 });
        }
      }
      return { lines, net, gap };
    };

    for (let i = 0; i < 80; i++) {
      const cols = i < 50 ? 4 : 3;
      const half = (cols * step) / 2;
      const res = tryNet(cols, targetX + (this.roll() * 2 - 1) * Math.min(half, 0.12 + (i % 50) * 0.02));
      if (res) return res;
    }
    for (const cols of [4, 3]) {
      const half = (cols * step) / 2;
      const steps = Math.ceil(half / 0.04);
      for (let k = steps; k >= 0; k--) {
        for (const s of k ? [1, -1] : [1]) {
          const res = tryNet(cols, targetX + (s * half * k) / steps);
          if (res) return res;
        }
      }
    }
    return null;
  }

  private planWild(
    ref: Poly,
    beat: BeatSpec,
    z: ZoneSpec,
    safeX: number,
    valid: (lines: CutLine[]) => boolean
  ): { lines: CutLine[]; gap: number } | null {
    const [minX, maxX] = this.limits;
    const width = polyMaxX(this.poly) - polyMinX(this.poly);
    const otherHand = 1 - beat.hand;
    const angleFor = (hand: number, prefer: number) => this.pickLean(ANGLE_SETS.wild, hand ? -1 : 1, prefer);
    const clampMove = z.room + width * 0.6;
    if (beat.i === 0) this.way = safeX > (minX + maxX) / 2 ? -1 : 1;

    for (let attempt = 0; attempt < 60; attempt++) {
      const kind = attempt < 40 || beat.kind === '*' ? beat.kind : '/';
      const scale = attempt < 8 ? 1 : attempt < 16 ? 0.75 : attempt < 28 ? 0.5 : 0.2;
      const flip = attempt > 5 && attempt % 2 ? -1 : 1;
      const rawMove = beat.move * this.way * scale * flip;
      const move = kind === '*' ? rawMove : Math.max(-clampMove, Math.min(clampMove, rawMove));
      const target = Math.max(minX, Math.min(maxX, safeX + move));
      const dir = move < 0 || (!move && this.roll() < 0.5) ? -1 : 1;
      const lines: CutLine[] = [];
      let gap = target;

      if (kind === '*') {
        const cx = safeX + rawMove * (0.7 + this.roll() * 0.8);
        gap = cx;
        const step = Math.max(0.6 * width, 0.16);
        if (cx < minX || cx > maxX) continue;
        for (const s of [-1, 1]) {
          for (let j = 0; j < 60; j++) {
            const line = this.beside(
              ref,
              cx + s * (z.room + (j >> 1) * step + (j % 2 ? 0.08 : 0)),
              this.pickLean(ANGLE_SETS.fan, (j + (s > 0 ? 1 : 0)) % 2 ? -1 : 1, s),
              s > 0 ? 1 : 0,
              s,
              j === 0
            );
            if (j > 0 && Math.abs((line.d - line.n[1] * 0.6) / line.n[0]) > 2.2) break;
            lines.push(line);
          }
        }
        const s = cx > this.x ? 1 : -1;
        lines.push(this.through(ref, this.x, angleFor(beat.hand, -s), beat.hand, s, z.cut[1], cx - s * z.room, false));
      } else if (kind === 'A') {
        lines.push(
          this.beside(ref, target - z.room, angleFor(1, -1), 1, -1, true),
          this.beside(ref, target + z.room, angleFor(0, 1), 0, 1, true)
        );
      } else {
        const edgeX = target - dir * z.room;
        const make = (hand: number) =>
          this.beside(
            ref,
            edgeX,
            kind === '|'
              ? 90 - dir * [5, 10, 15][Math.floor(this.roll() * 3)]
              : kind === 'x'
                ? angleFor(hand, -dir)
                : this.pickSlant(ANGLE_SETS.wild, hand, -dir),
            hand,
            -dir,
            true
          );
        lines.push(make(beat.hand));
        if (kind === 'x') lines.push(make(otherHand));
        if (kind !== 'x' && attempt < 20 && Math.abs(this.x - safeX) > 0.4) {
          const s = safeX > this.x ? 1 : -1;
          lines.push(
            this.through(
              ref,
              this.x,
              this.pickSlant(ANGLE_SETS.wild, otherHand, -s),
              otherHand,
              s,
              z.cut[0] + this.roll() * (z.cut[1] - z.cut[0]),
              null,
              false
            )
          );
        }
      }

      if (valid(lines)) return { lines, gap };
    }
    return null;
  }

  private land(wave: Wave, events: SimEvent[]): void {
    const stat = this.count[wave.zone];
    const prevLeft = this.left;
    const worldPoly = shiftPoly(this.poly, this.x);
    const parts: { line: CutLine; cut: SliceResult }[] = [];
    const drops: { poly: Poly; line: CutLine; share: number }[] = [];
    const prevX = this.x;
    const net = wave.net;
    let fall = 0;

    stat.waves++;
    stat.lines += net ? 1 : wave.lines.length;

    const netPoly = net
      ? clipHalfPlane(clipHalfPlane(worldPoly, [1, 0], net.span[0]), [-1, 0], -net.span[1])
      : worldPoly;

    for (const line of wave.lines) {
      const targetPoly = line.n[0] ? worldPoly : netPoly;
      const cut = targetPoly.length > 2 ? slicePoly(targetPoly, line.n, line.d) : null;
      if (cut) parts.push({ line, cut });
    }

    if (parts.length) {
      const usedLines = net ? wave.lines : parts.map((p) => p.line);
      const res = multiSlice(worldPoly, usedLines, net?.span);
      const fullA = polyArea(worldPoly);
      for (const d of res.drops) {
        drops.push({ poly: d.poly, line: usedLines[d.line], share: polyArea(d.poly) / fullA });
      }
      const reseat = reseatPoly(res.keep);
      const dxGoal = this.goal - this.x;
      fall = reseat.fall;
      this.poly = reseat.poly;
      this.left = Math.min(prevLeft - 1, reseat.rest);
      const [minX, maxX] = this.limits;
      this.x = Math.max(minX, Math.min(maxX, reseat.x));
      this.goal = Math.max(minX, Math.min(maxX, this.x + dxGoal));
    }

    stat.hits += net ? Math.min(1, parts.length) : parts.length;
    if (parts.length) stat.hurt++;

    events.push({
      type: 'land',
      wave,
      parts,
      drops,
      left: this.left,
      lost: prevLeft - this.left,
      fall,
      slip: this.x - prevX,
    });

    if (this.left < 1000) {
      this.over = true;
      this.plan = [];
      this.waves = [];
      events.push({ type: 'soup', left: this.left, cm: this.cm });
    }
  }
}
