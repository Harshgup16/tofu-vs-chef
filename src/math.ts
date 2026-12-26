import * as THREE from 'three';

export const v3 = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);

export const clamp = (x: number, min = 0, max = 1): number => Math.max(min, Math.min(max, x));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  target + (current - target) * Math.exp(-lambda * dt);

export const ease = {
  out: (t: number): number => 1 - (1 - clamp(t)) ** 3,
  in: (t: number): number => clamp(t) ** 3,
  both: (t: number): number => {
    const x = clamp(t);
    return x * x * (3 - 2 * x);
  },
  back: (t: number): number => {
    const x = clamp(t) - 1;
    return x * x * (2.7 * x + 1.7) + 1;
  },
};

export function createRng(seed: number): () => number {
  let state = (seed * 7919 + 3) >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 0x3c6ef35f) >>> 0;
    return state / 4294967296;
  };
  for (let i = 0; i < 5; i++) next();
  return next;
}

export const BOARD_HALF_WIDTH = 2.15;
export const BOARD_PLAY_HALF = 2.0;
export const TOFU_DEPTH = 0.82;
export const TOFU_HEIGHT = 1.3;
export const TOFU_MAX_X = 4.5; // units/s
export const INPUT_SCALE = 2048;
export const INPUT_MAX = 16384;
export const TOTAL_TICKS = 3600; // 60 s at 60 Hz
export const TOTAL_CM = 300;
export const CHEF_Z = -34.2;
export const CHEF_Y = -8.5;
export const CAM_DIST = 9.3;

export const quantizeMove = (dx: number): number =>
  Math.max(-INPUT_MAX, Math.min(INPUT_MAX, Math.round(dx * INPUT_SCALE)));

export const keyboardSpeed = (heldSeconds: number): number =>
  Math.min(TOFU_MAX_X, 1.1 + heldSeconds * 34);

