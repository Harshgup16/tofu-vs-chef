import type { Vec2 } from './poly';

export const ZONE_TICKS = 600;
export const NET_CELL = 0.42;
export const CLAW_CELL = 0.33;

export interface ZoneSpec {
  lines: number[];
  first: number;
  beat: number;
  reach: number;
  react: number;
  use: number;
  room: number;
  far: number;
  gate: number;
  cut: [number, number];
  two: boolean;
}

export interface BeatSpec {
  due: number;
  kind: string;
  hand: number;
  move: number;
  i: number;
  of: number;
}

export interface PlanItem {
  at: number;
  due: number;
  zone: number;
  z: ZoneSpec;
  k: number;
  beat: BeatSpec | null;
  hidden: boolean;
  pair: number;
  net: boolean;
  look?: string;
  slack?: number;
  n?: number;
  cross?: boolean;
  tell?: number;
  show?: number[];
  fade?: number;
  ghosts?: number;
}

export interface ChefDef {
  id: 'itacho' | 'iai' | 'santo';
  zones: ZoneSpec[];
}

export const ANGLE_NORMALS: Record<number, Vec2> = {
  45: [0.70710678, -0.70710678],
  50: [0.76604444, -0.64278761],
  55: [0.81915204, -0.57357644],
  60: [0.8660254, -0.5],
  65: [0.90630779, -0.42261826],
  70: [0.93969262, -0.34202014],
  75: [0.96592583, -0.25881905],
  80: [0.98480775, -0.17364818],
  85: [0.9961947, -0.08715574],
  90: [1, 0],
  95: [0.9961947, 0.08715574],
  100: [0.98480775, 0.17364818],
  105: [0.96592583, 0.25881905],
  110: [0.93969262, 0.34202014],
  115: [0.90630779, 0.42261826],
  120: [0.8660254, 0.5],
  125: [0.81915204, 0.57357644],
  130: [0.76604444, 0.64278761],
  135: [0.70710678, 0.70710678],
};

export const ANGLE_SETS = {
  calm: [30, 35, 25, 40, 20, 45, 15],
  wild: [35, 30, 25, 20, 40],
  fan: [35, 30, 20, 25, 15],
  dark: [15, 20],
};

const overrideZone = (base: ZoneSpec, reach: number, react: number, extra: Partial<ZoneSpec> = {}): ZoneSpec => ({
  reach,
  react,
  use: base.use,
  room: base.room,
  far: base.far,
  gate: base.gate,
  cut: base.cut,
  lines: base.lines,
  first: base.first,
  beat: base.beat,
  two: base.two,
  ...extra,
});

// Chef 0: Head Chef (Itacho)
const ITACHO_ZONES: ZoneSpec[] = [
  { lines: [1], first: 170, beat: 84, reach: 74, react: 27, use: 0.5, room: 0.12, far: 0.25, gate: 0, cut: [0.06, 0.1], two: false },
  { lines: [1, 1, 1, 2], first: 62, beat: 48, reach: 48, react: 22, use: 0.6, room: 0.1, far: 0.35, gate: 1, cut: [0.08, 0.13], two: false },
  { lines: [1, 2, 2], first: 112, beat: 42, reach: 42, react: 20, use: 0.7, room: 0.08, far: 0.45, gate: 0.8, cut: [0.12, 0.2], two: true },
  { lines: [1], first: 0, beat: 0, reach: 42, react: 18, use: 0.74, room: 0.16, far: 0.4, gate: 0, cut: [0.12, 0.26], two: true },
  { lines: [1, 1, 2], first: 46, beat: 30, reach: 30, react: 16, use: 0.82, room: 0.06, far: 0.5, gate: 0.6, cut: [0.15, 0.26], two: true },
  { lines: [1], first: 70, beat: 0, reach: 42, react: 14, use: 0.85, room: 0.08, far: 0, gate: 0, cut: [0.1, 0.24], two: true },
];

const ITACHO_Z3_CHOPS: number[][] = [
  [50], [112], [162, 173], [218], [264], [302, 313], [354], [392, 402], [438], [478, 488], [524],
];
const ITACHO_Z2_NETS: [number, number][] = [[448, 69], [520, 63], [590, 61]];
const ITACHO_Z4_SEQ = 'vvvvhvvvhvvhvvvhv';

const buildBeatSeq = (start: number, gaps: number[], hands: string, kinds: string, moves: number[]): BeatSpec[] => {
  let due = start;
  return [...kinds].map((kind, i) => {
    if (i > 0) due += gaps[i - 1];
    return {
      due,
      kind,
      hand: hands[i % hands.length] === 'L' ? 1 : 0,
      move: moves[i],
      i,
      of: kinds.length,
    };
  });
};

const ITACHO_Z5_BEATS: BeatSpec[] = [
  ...buildBeatSeq(70, [12, 12, 9, 8, 14], 'RL', '/////x', [0.3, 0, 0.35, 0.3, 0, -0.45]),
  ...buildBeatSeq(168, [7, 7, 11, 8, 7], 'RRRLRL', '///A//', [0.3, 0.3, 0.3, 0, -0.3, -0.3]),
  ...buildBeatSeq(258, [6, 6, 11, 7, 6, 12, 7], 'LR', '///x//x/', [0.45, 0, 0.3, 0.35, 0, 0, -0.45, 0]),
  ...buildBeatSeq(362, [8, 6, 6, 14, 8, 10], 'RLRLRLR', '////x/A', [0.3, 0.35, 0.3, 0, 0, -0.35, 0]),
  ...buildBeatSeq(464, [14, 12, 9, 8, 7, 6], 'LR', '/|/|//x', [0.3, 0, 0.35, 0.35, 0, 0, -0.3]),
  ...buildBeatSeq(572, [], 'R', '*', [1]),
];

// Chef 1: Iaido
const IAI_ZONES: ZoneSpec[] = [
  { lines: [1], first: 140, beat: 100, reach: 72, react: 26, use: 0.54, room: 0.12, far: 0.35, gate: 0, cut: [0.08, 0.13], two: false },
  { lines: [2], first: 80, beat: 70, reach: 43, react: 20, use: 0.7, room: 0.09, far: 0.46, gate: 0.9, cut: [0.14, 0.22], two: false },
  { lines: [2], first: 66, beat: 54, reach: 33, react: 17, use: 0.8, room: 0.06, far: 0.52, gate: 0.9, cut: [0.21, 0.32], two: false },
  { lines: [2], first: 68, beat: 54, reach: 31, react: 16, use: 0.82, room: 0.07, far: 0.52, gate: 0.9, cut: [0.23, 0.35], two: false },
  { lines: [2], first: 50, beat: 41, reach: 25, react: 13, use: 0.92, room: 0.06, far: 0.58, gate: 1, cut: [0.28, 0.43], two: false },
  { lines: [2], first: 70, beat: 0, reach: 28, react: 13, use: 0.94, room: 0.06, far: 0.62, gate: 1, cut: [0.34, 0.52], two: false },
];

const iaiItem = (z: ZoneSpec, n: number, step: number, singleReach: number, fade = 0): Partial<PlanItem> => {
  const tell = (n - 1) * step;
  return {
    look: 'iai',
    n,
    tell,
    show: Array.from({ length: n }, (_, i) => i * step),
    fade,
    z: overrideZone(z, tell + singleReach, tell + z.react),
  };
};

// Chef 2: Triple (Santo)
const SANTO_ZONES: ZoneSpec[] = [
  { lines: [3], first: 150, beat: 82, reach: 70, react: 27, use: 0.58, room: 0.1, far: 0.35, gate: 1, cut: [0.12, 0.18], two: true },
  { lines: [3], first: 66, beat: 52, reach: 50, react: 22, use: 0.7, room: 0.08, far: 0.42, gate: 1, cut: [0.14, 0.2], two: true },
  { lines: [3], first: 62, beat: 45, reach: 44, react: 19, use: 0.78, room: 0.07, far: 0.48, gate: 1, cut: [0.16, 0.24], two: true },
  { lines: [1], first: 62, beat: 0, reach: 41, react: 17, use: 0.82, room: 0.07, far: 0.45, gate: 0, cut: [0.16, 0.26], two: true },
  { lines: [3], first: 44, beat: 34, reach: 33, react: 15, use: 0.86, room: 0.06, far: 0.52, gate: 1, cut: [0.17, 0.28], two: true },
  { lines: [1], first: 66, beat: 0, reach: 39, react: 13, use: 0.88, room: 0.07, far: 0, gate: 0, cut: [0.14, 0.28], two: true },
];

const SANTO_SLACKS = [0.3, 0.2, 0.14, 0, 0.08];

const buildWaltz = (start: number, gaps: number[], kinds: string, moves: number[]): BeatSpec[] => {
  let due = start;
  return [...kinds].map((kind, i) => {
    if (i > 0) due += gaps[(i - 1) % gaps.length];
    return {
      due,
      kind,
      hand: i % 2,
      move: moves[i % moves.length],
      i,
      of: kinds.length,
    };
  });
};

const SANTO_Z5_BEATS: BeatSpec[] = [
  ...buildWaltz(70, [7, 7, 22], '//////', [0.3, 0.3, 0, -0.3, -0.3, 0]),
  ...buildWaltz(166, [7, 7, 20], '//xA//', [0.35, 0, -0.4, 0, 0.3, 0.3]),
  ...buildWaltz(258, [6, 7, 19], '/////x///', [0.35, 0.3, 0, 0, -0.3, 0.4, -0.35, -0.3, 0]),
  ...buildWaltz(388, [6, 7, 18], '//A/x////', [0.3, 0.3, 0, 0, -0.45, 0.3, 0.35, 0.3, 0]),
  ...buildWaltz(504, [8, 8], '///', [0.35, 0.3, 0.3]),
  { due: 578, kind: '*', hand: 0, move: 1, i: 0, of: 1 },
];

export const CHEF_DEFS: ChefDef[] = [
  { id: 'itacho', zones: ITACHO_ZONES },
  { id: 'iai', zones: IAI_ZONES },
  { id: 'santo', zones: SANTO_ZONES },
];

export function pickHand(item: Pick<PlanItem, 'zone' | 'k' | 'pair'>, zones: ZoneSpec[]): number {
  return zones[item.zone].two ? (item.k + Math.max(0, item.pair)) % 2 : 0;
}

export function buildChefPlan(chefIdx: number, fromZone: number): PlanItem[] {
  const plan: PlanItem[] = [];
  const push = (zone: number, dueLocal: number, k: number, extra: Partial<PlanItem> = {}) => {
    if (zone < fromZone) return;
    const z = extra.z ?? CHEF_DEFS[chefIdx].zones[zone];
    const base = zone * ZONE_TICKS;
    plan.push({
      at: base + dueLocal - z.reach,
      due: base + dueLocal,
      zone,
      z,
      k,
      beat: null,
      hidden: false,
      pair: -1,
      net: false,
      ...extra,
    });
  };

  if (chefIdx === 0) {
    ITACHO_ZONES.forEach((z, zone) => {
      if (zone < fromZone) return;
      if (zone === 5) {
        ITACHO_Z5_BEATS.forEach((beat, k) => {
          push(zone, beat.due, k, {
            beat,
            z: beat.kind === '*' ? { ...z, reach: 50 } : z,
          });
        });
      } else if (zone === 4) {
        const hz = { ...ITACHO_ZONES[3], use: z.use };
        let due = z.first;
        let prev = '';
        [...ITACHO_Z4_SEQ].forEach((ch, k) => {
          if (k > 0) due += ch === 'h' ? 4 + hz.reach : prev === 'h' ? 32 : z.beat;
          prev = ch;
          push(zone, due, k, ch === 'h' ? { hidden: true, z: hz } : {});
        });
      } else if (zone === 3) {
        ITACHO_Z3_CHOPS.forEach((group, k) => {
          group.forEach((offset, i) => {
            push(zone, offset + z.reach, k, {
              hidden: true,
              pair: group.length > 1 ? i : -1,
            });
          });
        });
      } else {
        let k = 0;
        for (let due = z.first; due <= (zone === 2 ? 364 : ZONE_TICKS); k++, due += z.beat) {
          push(zone, due, k);
        }
        if (zone === 2) {
          ITACHO_Z2_NETS.forEach(([due, reach], i) => {
            push(zone, due, k + i, {
              net: true,
              z: { ...z, reach, react: 20 },
            });
          });
        }
      }
    });
  } else if (chefIdx === 1) {
    const [z0, z1, z2, z3, z4, z5] = IAI_ZONES;
    const seq = (zone: number, z: ZoneSpec, counts: number[], step: number, singleReach: number, fade = 0) => {
      counts.forEach((n, k) => {
        const due = z.first + k * z.beat;
        if (due <= ZONE_TICKS) push(zone, due, k, iaiItem(z, n, step, n === 1 ? singleReach : z.reach, fade));
      });
    };
    seq(0, z0, [1, 1, 1, 1, 1], 0, z0.reach);
    seq(1, z1, [2, 1, 2, 3, 1, 2, 3, 2], 12, 42);
    seq(2, z2, [2, 1, 3, 2, 1, 3, 1, 2, 3, 2], 9, 28);
    seq(3, z3, [1, 2, 3, 1, 2, 3, 2, 1, 3, 3], 10, 28, 13);
    seq(4, z4, [2, 1, 3, 1, 1, 3, 2, 1, 3, 1, 2, 1, 3], 6, 24);
    (
      [
        [67, 3], [98, 2], [125, 1], [156, 2],
        [211, 5], [242, 2], [268, 1], [299, 2],
        [354, 5], [385, 2], [410, 1], [441, 2],
        [508, 7],
      ] as [number, number][]
    ).forEach(([due, n], k) => {
      push(5, due, k, iaiItem(z5, n, n === 2 ? 5 : 6, n < 3 ? 26 : z5.reach + (n > 3 ? 2 : 0)));
    });
    push(5, 578, 13, {
      look: 'iai',
      beat: { due: 578, kind: '*', hand: 0, move: 1, i: 0, of: 1 },
      tell: 0,
      z: overrideZone(z5, 58, 18, { use: 0.86 }),
    });
  } else {
    for (const zone of [0, 1, 2, 4]) {
      const z = SANTO_ZONES[zone];
      for (let k = 0, due = z.first; due <= ZONE_TICKS; k++, due += z.beat) {
        push(zone, due, k, {
          look: 'trio',
          slack: SANTO_SLACKS[zone],
          n: 3,
          cross: zone === 2 && k % 3 === 2,
        });
      }
    }
    const z3 = SANTO_ZONES[3];
    let k = 0;
    for (let due = z3.first; due + 24 <= ZONE_TICKS; due += 80, k++) {
      for (let p = 0; p < 3; p++) {
        push(3, due + p * 12, k, { pair: p, n: 1, look: 'chase' });
      }
      if (due + 24 + 37 <= ZONE_TICKS) {
        push(3, due + 24 + 37, k, {
          look: 'trio',
          slack: 0.12,
          n: 3,
          z: overrideZone(z3, 37, 16, { gate: 1 }),
        });
      }
    }
    SANTO_Z5_BEATS.forEach((beat, i) => {
      push(5, beat.due, i, {
        beat,
        look: 'trio',
        ...(beat.kind === '*' ? { z: overrideZone(SANTO_ZONES[5], 54, 16) } : {}),
      });
    });
  }

  return plan.sort((a, b) => a.at - b.at || a.due - b.due);
}

