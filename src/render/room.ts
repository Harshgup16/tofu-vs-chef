import * as THREE from 'three';
import { BOARD_HALF_WIDTH, CHEF_Z, clamp, ease } from '../math';
import { BENCH_COMMON } from './glsl';
import { makeSakeLabelTexture } from './noise';
import type { PropPack } from './props';
import type { TexturePack } from './textures';
import type { SharedBenchUniforms } from './weapons';

const CELL_COUNT = 48;

const shadowPlaneGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

export interface ContactShadow extends THREE.Mesh {
  set: (hx: number, hz: number, round?: number, k?: number) => void;
}

export function createContactShadow(soft: number, strength: number): ContactShadow {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.MultiplyBlending,
    premultipliedAlpha: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      halfs: { value: [0.5, 0.41] },
      round: { value: 0 },
      soft: { value: soft },
      k: { value: strength },
    },
    vertexShader: /* glsl */ `
      uniform vec2 halfs;
      uniform float soft;
      varying vec2 v;
      void main() {
        v = position.xz * 2.0 * (halfs + soft * 1.6);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(v.x, 0.0, v.y, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec2 halfs;
      uniform float soft, round, k;
      varying vec2 v;
      void main() {
        vec2 d = max(abs(v) - halfs * (1.0 - round), 0.0);
        float l = length(d) - min(halfs.x, halfs.y) * round;
        float a = k * exp(-max(l, 0.0) * 3.0 / soft) * (1.0 - smoothstep(soft * 0.7, soft * 1.6, l));
        gl_FragColor = vec4(mix(vec3(1.0), vec3(0.08, 0.04, 0.02), a), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(shadowPlaneGeo, mat) as unknown as ContactShadow;
  mesh.renderOrder = 1;
  mesh.set = (hx: number, hz: number, round = 0, k = strength) => {
    mat.uniforms.halfs.value = [hx, hz];
    mat.uniforms.round.value = round;
    mat.uniforms.k.value = k;
  };
  return mesh;
}

const BOARD_V = /* glsl */ `
varying vec3 vW, vN;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const BOARD_F = /* glsl */ `
uniform sampler2D uBoardMap;
uniform sampler2D uBoardRough;
varying vec3 vW, vN;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);

  // Single continuous seamless Japanese hinoki cypress slab (zero plank lines, zero cuts!)
  vec2 buv = N.y > 0.5
    ? vec2((vW.x + 2.12) * (0.94 / 4.24) + 0.03, vW.z * 0.145)
    : vec2(vW.z * 0.145, vW.y * 0.35 + 0.25);

  vec3 texCol = texture2D(uBoardMap, buv).rgb;
  // Enhance natural growth-ring contrast so the flowing wood grain reads unmistakably at grazing angles
  vec3 col = pow(max(texCol, vec3(0.0)), vec3(1.18)) * 0.92;
  float gLum = dot(col, vec3(0.299, 0.587, 0.114));
  float gBoost = clamp((gLum - 0.34) * 1.65 + 0.34, 0.08, 0.95);
  col = mix(col * (gBoost / max(gLum, 0.001)), col, 0.30);

  // Very soft natural timber tone drift along the 48m slab to avoid noticeable repetition
  float drift = nz(vec2(vW.x * 0.28 + 1.3, vW.z * 0.038)).r;
  col *= 0.92 + 0.14 * drift;

  // Subtle soft moisture sheen right down the active center lane (zero lines or blotchy stains)
  float dampNoise = nz(vec2(vW.x * 0.55, vW.z * 0.05)).g;
  float dampMask = exp(-vW.x * vW.x * 0.55) * smoothstep(0.38, 0.92, dampNoise + uWet * 0.18) * uWet * 0.22;
  col *= mix(1.0, 0.92, dampMask);

  // Subtle edge AO where the slab drops down to the brushed stainless steel counter
  float ao = mix(0.64, 1.0, smoothstep(0.0, 0.28, 2.12 - abs(vW.x)));
  if (N.y < 0.5) col *= 0.62;

  // Physically varied wood roughness: denser latewood rings catch satin light, earlywood stays matte
  float mapRough = texture2D(uBoardRough, buv).g;
  float rough = mix(clamp(mapRough * 0.85 + 0.10, 0.32, 0.62), 0.24, dampMask);

  // Delicate natural wood-grain micro-bump
  float lum = dot(texCol, vec3(0.299, 0.587, 0.114));
  N = bumpGrad(N, vW, lum * 0.0042);

  Mat m = Mat(col, 0.0, rough, ao, 0.04, vec3(0.0));
  vec3 outC = shadeBench(vW, N, V, m, 0.0, dampMask * 0.24);
  gl_FragColor = vec4(outC, 1.0);
}`;

const COUNTER_F = /* glsl */ `
varying vec3 vW, vN;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  float brush = nz(vec2(vW.x * 1.4, vW.z * 26.0)).g;
  vec4 patina = nz(vW.xz * 0.65);
  vec3 col = vec3(0.085, 0.095, 0.10) * (0.76 + 0.44 * patina.r);
  N = bumpGrad(N, vW, (brush - 0.5) * 0.0012);
  Mat m = Mat(col, 0.72, 0.30 + 0.14 * brush + 0.12 * patina.g, 0.85, 0.04, vec3(0.0));
  vec3 c = shadeBench(vW, N, V, m, 0.0, uWet * 0.22);
  gl_FragColor = vec4(c, 1.0);
}`;

const SHATTER_V = /* glsl */ `
attribute float cell;
uniform vec3 cp[${CELL_COUNT}];
uniform vec4 cq[${CELL_COUNT}];
uniform vec3 cc[${CELL_COUNT}];
varying vec3 vW, vN;
void main() {
  int ci = int(cell + 0.5);
  vec3 cm = position - cc[ci];
  vec4 q = cq[ci];
  vec3 pos = cm + 2.0 * cross(q.xyz, cross(q.xyz, cm) + q.w * cm) + cc[ci] + cp[ci];
  vec4 w = modelMatrix * vec4(pos, 1.0);
  vW = w.xyz;
  vN = mat3(modelMatrix) * (normal + 2.0 * cross(q.xyz, cross(q.xyz, normal) + q.w * normal));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

// Staggered kiln-fired artisan Japanese ceramic brick wall (deep mortar, warm-cool glaze variation, fwidth AA!)
const TILE_F = /* glsl */ `
varying vec3 vW, vN;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  vec2 p = abs(N.x) > abs(N.z) ? vW.zy : vW.xy;
  // Running-bond artisan brick proportions (wide low kiln brick)
  float row = floor(p.y * 1.42);
  float stagger = mod(row, 2.0) * 0.5;
  vec2 brickUv = vec2(p.x * 0.85 + stagger, p.y * 1.42);
  vec2 cell = floor(brickUv);
  vec2 f = fract(brickUv);
  // Crisp derivative-antialiased mortar joint
  vec2 fw = max(fwidth(brickUv) * 1.25, vec2(0.015));
  float gx = 1.0 - smoothstep(0.025, 0.025 + fw.x, min(f.x, 1.0 - f.x));
  float gy = 1.0 - smoothstep(0.045, 0.045 + fw.y, min(f.y, 1.0 - f.y));
  float grout = max(gx, gy);

  vec4 n0 = nz(p * 0.38 + cell * 0.17);
  vec4 n1 = nz(p * 2.8 + cell * 0.31);
  float drip = nz(vec2(p.x * 4.5 + h21(cell) * 9.0, p.y * 0.45)).r;
  float r = h21(cell + 3.1);
  // Rich natural kiln-fired palette: warm smoked clay, olive slate, deep ash charcoal
  vec3 kilnA = vec3(0.115, 0.095, 0.078);
  vec3 kilnB = vec3(0.082, 0.092, 0.075);
  vec3 kilnC = vec3(0.068, 0.062, 0.056);
  vec3 brickCol = mix(kilnA, kilnB, smoothstep(0.2, 0.8, r));
  brickCol = mix(brickCol, kilnC, smoothstep(0.55, 0.95, h21(cell + 17.3)));
  brickCol *= (0.78 + 0.34 * n0.r) * (0.88 + 0.22 * drip);
  // Subtle warm kitchen soot darkening near ceiling & range hood
  float soot = 1.0 - smoothstep(4.5, 13.0, vW.y) * 0.42;
  brickCol *= soot;

  vec3 mortarCol = vec3(0.026, 0.023, 0.020) * (0.8 + 0.4 * n1.g);
  vec3 col = mix(brickCol, mortarCol, grout);

  // Subtle hand-laid brick tilt + wavy glaze micro-bump
  vec2 tilt = (h22(cell + 9.2) - 0.5) * 0.095 * (1.0 - grout);
  N = normalize(N + vec3(tilt.x, tilt.y, tilt.x * 0.3));
  float h = -grout * 0.024 + (n0.g - 0.5) * 0.0045 + (n1.r - 0.5) * 0.0018;
  N = bumpGrad(N, vW, h);

  float glazeRough = mix(0.26 + 0.22 * n0.r + 0.12 * n1.g, 0.94, grout);
  Mat m = Mat(col, 0.0, glazeRough, mix(0.95, 0.32, grout), 0.052, vec3(0.0));
  vec3 outC = shadeBench(vW, N, V, m, 0.0, (1.0 - grout) * (0.35 + 0.3 * drip));
  gl_FragColor = vec4(outC, 1.0);
}`;

// Rich walnut / smoked Japanese cedar plank shader for shelving
const SHELF_WOOD_F = /* glsl */ `
varying vec3 vW, vN;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  float u = vW.z * 0.35;
  float v = vW.x * 1.4 + vW.y * 0.8;
  vec4 n0 = nz(vec2(u * 0.55, v * 0.45));
  vec4 n1 = nz(vec2(u * 3.8, v * 6.5));
  float rings = sin((v * 8.0 + n0.r * 5.2) * PI) * 0.5 + 0.5;
  float grain = rings * 0.62 + n1.r * 0.38;
  vec3 darkW = vec3(0.095, 0.056, 0.028);
  vec3 warmW = vec3(0.22, 0.13, 0.062);
  vec3 col = mix(darkW, warmW, grain);
  float lipWear = smoothstep(0.4, 0.95, abs(N.x)) * 0.18;
  col *= 1.0 + lipWear;
  N = bumpGrad(N, vW, grain * 0.0028);
  Mat m = Mat(col, 0.0, 0.42 + 0.24 * (1.0 - grain), 0.88, 0.042, vec3(0.0));
  gl_FragColor = vec4(shadeBench(vW, N, V, m, 0.0, 0.25), 1.0);
}`;

interface CellState {
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  mid: THREE.Vector3;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  wait: number;
}

export class KitchenRoom {
  group = new THREE.Group();
  private cells: CellState[] = [];
  private uniforms: {
    cp: { value: THREE.Vector3[] };
    cq: { value: THREE.Quaternion[] };
    cc: { value: THREE.Vector3[] };
  };
  private broken = -1;
  private steam: THREE.Mesh;
  private dust: THREE.Points;
  private glow: THREE.Mesh;
  private timeU = { value: 0 };
  private steamK = { value: 1 };
  private flameMats: THREE.MeshBasicMaterial[] = [];

  constructor(tex: TexturePack, shared: SharedBenchUniforms) {
    this.cells = Array.from({ length: CELL_COUNT }, () => ({
      at: new THREE.Vector3(),
      turn: new THREE.Quaternion(0, 0, 0, 1),
      mid: new THREE.Vector3(),
      v: new THREE.Vector3(),
      spin: new THREE.Vector3(),
      wait: 0,
    }));
    this.uniforms = {
      cp: { value: this.cells.map((c) => c.at) },
      cq: { value: this.cells.map((c) => c.turn) },
      cc: { value: this.cells.map((c) => c.mid) },
    };

    const cellUniforms = this.uniforms;
    const patchShatter = (mat: THREE.Material, key: string) => {
      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, cellUniforms);
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            attribute float cell;
            uniform vec3 cp[${CELL_COUNT}];
            uniform vec4 cq[${CELL_COUNT}];
            uniform vec3 cc[${CELL_COUNT}];`
          )
          .replace(
            '#include <begin_vertex>',
            `int ci = int(cell + 0.5);
            vec3 cm = position - cc[ci];
            vec4 q = cq[ci];
            vec3 transformed = cm + 2.0 * cross(q.xyz, cross(q.xyz, cm) + q.w * cm) + cc[ci] + cp[ci];`
          );
      };
      mat.customProgramCacheKey = () => `kitchen-cell-${key}`;
    };

    let cellCursor = 1;
    const assignCell = (geo: THREE.BufferGeometry, cx: number, cy: number, cz: number, fixedZero = false) => {
      const idx = fixedZero ? 0 : (cellCursor++ % (CELL_COUNT - 1)) + 1;
      if (!fixedZero) this.cells[idx].mid.set(cx, cy, cz);
      const count = geo.attributes.position.count;
      const arr = new Float32Array(count);
      arr.fill(idx);
      geo.setAttribute('cell', new THREE.BufferAttribute(arr, 1));
    };

    // 1. Hinoki cutting board (benchmark wet glossy shader + carved knife marks!)
    const boardLen = 48.5;
    const bevel = 0.06;
    const profile: [number, number][] = [
      [-BOARD_HALF_WIDTH, -0.5],
      [-BOARD_HALF_WIDTH, -0.06],
      [-BOARD_HALF_WIDTH + 0.018, -0.018],
      [-BOARD_HALF_WIDTH + bevel, 0],
      [BOARD_HALF_WIDTH - bevel, 0],
      [BOARD_HALF_WIDTH - bevel * 0.3, -0.018],
      [BOARD_HALF_WIDTH, -0.06],
      [BOARD_HALF_WIDTH, -0.5],
    ];
    const nx = [-1, -1, -0.7, 0, 0, 0.7, 1, 1];
    const ny = [0, 0, 0.7, 1, 1, 0.7, 0, 0];
    const pos: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];

    for (let s = 0; s <= 32; s++) {
      const z = 17.5 - (boardLen * s) / 32;
      profile.forEach(([px, py], j) => {
        pos.push(px, py, z);
        nor.push(nx[j], ny[j], 0);
      });
    }
    for (let s = 0; s < 32; s++) {
      for (let j = 0; j < profile.length - 1; j++) {
        const a = s * profile.length + j;
        const b = a + profile.length;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const endStart = pos.length / 3;
    for (const [px, py] of [
      [-BOARD_HALF_WIDTH, -0.5],
      [BOARD_HALF_WIDTH, -0.5],
      [BOARD_HALF_WIDTH, 0],
      [-BOARD_HALF_WIDTH, 0],
    ]) {
      pos.push(px, py, -31);
      nor.push(0, 0, -1);
    }
    idx.push(endStart + 1, endStart, endStart + 2, endStart, endStart + 3, endStart + 2);

    const boardGeo = new THREE.BufferGeometry();
    boardGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    boardGeo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    boardGeo.setIndex(idx);

    const texLoader = new THREE.TextureLoader();
    const aniso = matchMedia('(pointer: coarse)').matches ? 2 : 8;
    const boardMap = texLoader.load('/board_albedo.jpg');
    boardMap.colorSpace = THREE.SRGBColorSpace;
    boardMap.wrapS = boardMap.wrapT = THREE.RepeatWrapping;
    boardMap.anisotropy = aniso;
    const boardRough = texLoader.load('/board_rough.jpg');
    boardRough.colorSpace = THREE.NoColorSpace;
    boardRough.wrapS = boardRough.wrapT = THREE.RepeatWrapping;
    boardRough.anisotropy = aniso;

    const boardMat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uBoardMap: { value: boardMap }, uBoardRough: { value: boardRough } },
      vertexShader: BOARD_V,
      fragmentShader: BENCH_COMMON + BOARD_F,
    });
    const board = new THREE.Mesh(boardGeo, boardMat);
    board.receiveShadow = true;
    board.frustumCulled = false;
    this.group.add(board);

    // 2. Dark brushed stainless counter slab flanking the board
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(11.5, 1.4, 58),
      new THREE.ShaderMaterial({
        uniforms: { ...shared },
        vertexShader: BOARD_V,
        fragmentShader: BENCH_COMMON + COUNTER_F,
      })
    );
    counter.position.set(0, -1.2, -14);
    counter.receiveShadow = true;
    this.group.add(counter);

    // 3. Vertical glazed olive-slate tile walls (shatter-enabled!)
    const tileMat = new THREE.ShaderMaterial({
      uniforms: { ...shared, ...this.uniforms },
      vertexShader: SHATTER_V,
      fragmentShader: BENCH_COMMON + TILE_F,
    });

    // Stainless steel calibrated to physicallybased.info linear RGB (0.669, 0.639, 0.598), metalness 1.0
    const steelMat = new THREE.MeshStandardMaterial({
      map: tex.stainless,
      color: new THREE.Color().setRGB(0.669, 0.639, 0.598),
      metalness: 1.0,
      roughness: 0.28,
      envMapIntensity: 1.05,
    });
    patchShatter(steelMat, 'steel');

    const darkFrameMat = new THREE.MeshStandardMaterial({
      color: '#141210',
      roughness: 0.55,
      metalness: 0.65,
    });
    patchShatter(darkFrameMat, 'frame');

    const addPart = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, fixed = false, rx = 0, ry = 0, rz = 0) => {
      assignCell(geo, x, y, z, fixed);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      m.receiveShadow = false;
      m.castShadow = false;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };

    // Enclosing ceiling & floor
    const ceil = new THREE.Mesh(new THREE.BoxGeometry(24, 0.6, 80), new THREE.MeshStandardMaterial({ color: '#0a0908', roughness: 0.92 }));
    ceil.position.set(0, 14.2, -16);
    this.group.add(ceil);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 80), new THREE.MeshStandardMaterial({ color: '#100d0b', roughness: 0.85 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -8.5, -16);
    this.group.add(floor);

    for (const s of [-1, 1]) {
      addPart(new THREE.BoxGeometry(0.35, 22, 68), tileMat, s * 8.45, 2.8, -16, true);
    }
    addPart(new THREE.BoxGeometry(22, 24, 0.5), tileMat, 0, 3.5, -48.6, true);

    // Back stove counter & glowing blue flames
    addPart(new THREE.BoxGeometry(19, 1.4, 4.5), steelMat, 0, -1.6, -45.5, true);
    const stoveTop = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.2, 3.6), new THREE.MeshStandardMaterial({ color: '#1a1b1e', metalness: 0.82, roughness: 0.36 }));
    stoveTop.position.set(0, -0.82, -45.4);
    this.group.add(stoveTop);

    for (const bx of [-2.4, 2.1, 4.2]) {
      const fMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#2888ff').multiplyScalar(2.8),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.flameMats.push(fMat);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const fl = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 5), fMat);
        fl.position.set(bx + Math.cos(a) * 0.42, -0.58, -45.4 + Math.sin(a) * 0.42);
        fl.rotation.z = Math.cos(a) * -0.22;
        this.group.add(fl);
      }
    }

    // Stainless range hood with warm recessed under-hood task light bar
    addPart(new THREE.BoxGeometry(19, 2.1, 6.2), steelMat, 0, 10.6, -45.4, false);
    addPart(new THREE.BoxGeometry(19.2, 0.25, 0.3), darkFrameMat, 0, 9.55, -42.3, false);
    const hoodLed = new THREE.Mesh(
      new THREE.BoxGeometry(12.5, 0.12, 0.28),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd39b').multiplyScalar(3.4) })
    );
    hoodLed.position.set(0, 9.5, -44.2);
    this.group.add(hoodLed);
    // Keep only the single big commercial stockpot far left (real copper pots & utensil rails come from GLBs!)
    addPart(new THREE.CylinderGeometry(1.38, 1.32, 2.75, 28), steelMat, -7.2, 0.48, -45.6);

    // Detailed commercial stainless cupboard / fridge doors on right wall (recessed seams, louvers, handles, indicator LED)
    const fridgeMat = new THREE.MeshStandardMaterial({
      map: tex.stainless,
      color: new THREE.Color().setRGB(0.55, 0.525, 0.49),
      metalness: 1.0,
      roughness: 0.30,
      envMapIntensity: 1.0,
    });
    patchShatter(fridgeMat, 'fridge');
    addPart(new THREE.BoxGeometry(4.2, 16, 12.2), fridgeMat, 7.6, 5.2, -32.2, false);
    // Double vertical door seams & center divider
    addPart(new THREE.BoxGeometry(0.14, 15.6, 0.16), darkFrameMat, 5.48, 5.2, -32.2, false);
    addPart(new THREE.BoxGeometry(0.14, 0.16, 12.0), darkFrameMat, 5.48, 5.1, -32.2, false);
    addPart(new THREE.BoxGeometry(0.14, 0.16, 12.0), darkFrameMat, 5.48, 10.6, -32.2, false);
    // Louver vent slats near bottom of fridge cupboard
    for (let li = 0; li < 5; li++) {
      addPart(new THREE.BoxGeometry(0.10, 0.12, 9.6), darkFrameMat, 5.46, -1.3 + li * 0.36, -32.2, false);
    }
    // Chrome vertical bar handles with mounting standoffs
    for (const [hy, hz] of [[7.6, -31.1], [7.6, -33.3], [2.7, -31.1], [2.7, -33.3]] as [number, number][]) {
      addPart(new THREE.CylinderGeometry(0.08, 0.08, 2.35, 10), steelMat, 5.22, hy, hz, false);
      addPart(new THREE.BoxGeometry(0.26, 0.14, 0.14), steelMat, 5.36, hy + 0.95, hz, false);
      addPart(new THREE.BoxGeometry(0.26, 0.14, 0.14), steelMat, 5.36, hy - 0.95, hz, false);
    }
    // Subtle warm power indicator dot on upper fridge header
    const led = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 10, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff9d44').multiplyScalar(3.5) })
    );
    led.position.set(5.42, 11.4, -29.2);
    this.group.add(led);

    // Subtle upper dark-framed chef cupboard cabinet flanking left backsplash behind stove
    const cabMat = new THREE.MeshStandardMaterial({ map: tex.woodWall, color: '#38271b', roughness: 0.62 });
    patchShatter(cabMat, 'cab');
    addPart(new THREE.BoxGeometry(6.8, 3.2, 2.2), cabMat, -7.2, 9.2, -47.2, false);
    addPart(new THREE.BoxGeometry(0.14, 3.0, 0.18), darkFrameMat, -7.2, 9.2, -46.08, false);
    for (const hx of [-7.7, -6.7]) {
      addPart(new THREE.CylinderGeometry(0.06, 0.06, 1.1, 8), steelMat, hx, 8.9, -45.95, false);
    }

    // Overhead glowing LED linear ceiling strip matching analytical uTubeA/uTubeB
    const tube = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.16, 36),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1dc').multiplyScalar(4.8) })
    );
    tube.position.set(0, 12.6, -21);
    this.group.add(tube);
    addPart(new THREE.CylinderGeometry(0.28, 0.28, 52, 12), darkFrameMat, 4.4, 12.8, -22, false, Math.PI / 2, 0, 0);

    // Floor-to-ceiling shelves with upgraded deep glass + washi calligraphy labels + glazed ceramics
    this.buildShelves(tex, shared, patchShatter, assignCell);

    // Rising steam behind chef
    const steamGeo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    steamGeo.index = quad.index;
    steamGeo.setAttribute('position', quad.attributes.position);
    steamGeo.setAttribute('uv', quad.attributes.uv);
    const sAt = new Float32Array(22 * 4);
    const sKind = new Float32Array(22);
    for (let i = 0; i < 22; i++) {
      const bx = [-7.2, -2.6, 7.2, 2.4][i % 4];
      sAt.set([bx + (Math.random() - 0.5) * 1.6, i % 4 === 0 ? 3.2 : 1.8, -46.2, 2.8 + Math.random() * 2.5], i * 4);
      sKind[i] = i / 22;
    }
    steamGeo.setAttribute('at', new THREE.InstancedBufferAttribute(sAt, 4));
    steamGeo.setAttribute('kind', new THREE.InstancedBufferAttribute(sKind, 1));
    steamGeo.instanceCount = 22;

    this.steam = new THREE.Mesh(
      steamGeo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { time: this.timeU, k: this.steamK },
        vertexShader: /* glsl */ `
          attribute vec4 at;
          attribute float kind;
          uniform float time;
          varying vec2 vu;
          varying float vk, vs;
          void main() {
            float t = fract(time * 0.11 + kind * 7.3);
            vs = kind;
            vu = uv - 0.5;
            vk = smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.45, 1.0, t));
            vec3 c = at.xyz + vec3(sin(time * 0.5 + kind * 40.0) * 0.5 * t + (t * t) * 1.2 * sin(kind * 90.0), t * 8.2, 0.0);
            vec4 m = viewMatrix * vec4(c, 1.0);
            m.xy += position.xy * at.w * (0.55 + t * 1.5);
            gl_Position = projectionMatrix * m;
          }`,
        fragmentShader: /* glsl */ `
          uniform float time, k;
          varying vec2 vu;
          varying float vk, vs;
          float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float n(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y);
          }
          void main() {
            float r = length(vu);
            vec2 p = vu * 4.0 + vs * 31.0 + vec2(0.0, -time * 0.35);
            float d = n(p) * 0.6 + n(p * 2.3 + 4.0) * 0.4;
            float a = (1.0 - smoothstep(0.05, 0.5, r)) * smoothstep(0.28, 0.8, d) * vk * 0.22 * k;
            gl_FragColor = vec4(vec3(1.0, 0.86, 0.68) * 0.7, a);
          }`,
      })
    );
    this.steam.frustumCulled = false;
    this.steam.renderOrder = 2;
    this.group.add(this.steam);

    // Floating warm dust motes
    const dustPos = new Float32Array(110 * 3);
    for (let i = 0; i < 110; i++) {
      dustPos.set([(Math.random() - 0.5) * 13, Math.random() * 10 - 1, -Math.random() * 26], i * 3);
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    this.dust = new THREE.Points(
      dustGeo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { time: this.timeU, size: { value: 1 } },
        vertexShader: /* glsl */ `
          uniform float time, size;
          varying float k;
          void main() {
            vec3 p = position;
            p.x += sin(time * 0.22 + p.z * 3.0) * 0.6;
            p.y = mod(p.y + time * 0.10 + sin(time * 0.3 + p.x) * 0.2, 10.0) - 1.0;
            vec4 m = modelViewMatrix * vec4(p, 1.0);
            k = smoothstep(1.2, 4.0, -m.z) * (1.0 - smoothstep(1.0, 5.5, abs(p.x))) * (0.3 + 0.7 * fract(position.z * 17.3));
            gl_PointSize = size * (0.4 + fract(position.x * 9.7)) / -m.z;
            gl_Position = projectionMatrix * m;
          }`,
        fragmentShader: /* glsl */ `
          varying float k;
          void main() {
            float r = length(gl_PointCoord - 0.5);
            gl_FragColor = vec4(vec3(1.0, 0.78, 0.52) * 0.5, (1.0 - smoothstep(0.1, 0.5, r)) * k * 0.5);
          }`,
      })
    );
    this.dust.frustumCulled = false;
    this.group.add(this.dust);

    const coneGeo = new THREE.CylinderGeometry(0.35, 5.2, 11, 40, 1, true);
    coneGeo.translate(0, 5.6, 0);
    this.glow = new THREE.Mesh(
      coneGeo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          varying float y, f;
          void main() {
            y = uv.y;
            vec3 n = normalize(normalMatrix * normal);
            vec4 m = modelViewMatrix * vec4(position, 1.0);
            f = abs(dot(n, normalize(m.xyz)));
            gl_Position = projectionMatrix * m;
          }`,
        fragmentShader: /* glsl */ `
          varying float y, f;
          void main() {
            gl_FragColor = vec4(vec3(1.0, 0.74, 0.48) * 0.026 * pow(clamp(f, 0.001, 1.0), 2.2) * clamp(y * y, 0.0, 1.0), 1.0);
          }`,
      })
    );
    this.group.add(this.glow);
  }

  private buildShelves(
    _tex: TexturePack,
    shared: SharedBenchUniforms,
    patchShatter: (m: THREE.Material, k: string) => void,
    assignCell: (geo: THREE.BufferGeometry, x: number, y: number, z: number, fixed?: boolean) => void
  ): void {
    const rackMat = new THREE.MeshStandardMaterial({ color: '#141210', metalness: 0.78, roughness: 0.35, envMapIntensity: 0.95 });
    const shelfWoodMat = new THREE.ShaderMaterial({
      uniforms: { ...shared, ...this.uniforms },
      vertexShader: SHATTER_V,
      fragmentShader: BENCH_COMMON + SHELF_WOOD_F,
    });
    const shelfLedMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffbe74').multiplyScalar(2.4) });
    // Background shelf vessels: true dielectrics (metalness 0.0, no clearcoat) calibrated via physicallybased.info
    const whiteMat = new THREE.MeshStandardMaterial({ color: '#cfc5b4', roughness: 0.16, metalness: 0.0, envMapIntensity: 1.25 });
    const redMat = new THREE.MeshStandardMaterial({ color: '#6e140c', roughness: 0.15, metalness: 0.0, envMapIntensity: 1.3 });
    const blueMat = new THREE.MeshStandardMaterial({ color: '#192a48', roughness: 0.16, metalness: 0.0, envMapIntensity: 1.25 });
    const brownBottleMat = new THREE.MeshStandardMaterial({ color: '#2b0d02', roughness: 0.04, metalness: 0.0, envMapIntensity: 1.6 });
    const greenBottleMat = new THREE.MeshStandardMaterial({ color: '#081f0e', roughness: 0.05, metalness: 0.0, envMapIntensity: 1.6 });
    const labelTexA = makeSakeLabelTexture('KURO', 'AGED RESERVE', true);
    const labelTexB = makeSakeLabelTexture('SATO', 'HOUSE BREW', false);
    const labelMatA = new THREE.MeshStandardMaterial({ map: labelTexA, roughness: 0.86, envMapIntensity: 0.4 });
    const labelMatB = new THREE.MeshStandardMaterial({ map: labelTexB, roughness: 0.86, envMapIntensity: 0.4 });
    // Aged kitchen copper based on physicallybased.info linear Copper (0.932, 0.623, 0.522), scaled ~0.85x for patina
    const copperMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.79, 0.53, 0.44), metalness: 1.0, roughness: 0.22, envMapIntensity: 1.25 });

    // Only rackMat is assigned cell indices for Zone 5 shatter; shelf vessels stay static & batched via InstancedMesh!
    patchShatter(rackMat, 'rack');

    const bowlGeo = new THREE.LatheGeometry(
      [new THREE.Vector2(0, 0), new THREE.Vector2(0.32, 0), new THREE.Vector2(0.45, 0.15), new THREE.Vector2(0.62, 0.42), new THREE.Vector2(0.58, 0.44), new THREE.Vector2(0.35, 0.14), new THREE.Vector2(0, 0.12)],
      20
    );
    const bottleGeo = new THREE.LatheGeometry(
      [new THREE.Vector2(0, 0), new THREE.Vector2(0.34, 0), new THREE.Vector2(0.38, 0.06), new THREE.Vector2(0.38, 1.45), new THREE.Vector2(0.34, 1.7), new THREE.Vector2(0.15, 2.1), new THREE.Vector2(0.14, 2.45), new THREE.Vector2(0, 2.45)],
      20
    );
    const labelGeo = new THREE.CylinderGeometry(0.386, 0.386, 0.78, 16, 1, true, -0.95, 1.9);
    const potGeo = new THREE.CylinderGeometry(0.75, 0.72, 1.05, 18);
    const plateGeo = new THREE.CylinderGeometry(0.62, 0.45, 0.12, 18);

    let seed = 1337;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const shelfHeights = [0.25, 2.65, 5.15, 7.65, 10.1];
    // Batch all static shelf props into InstancedMeshes (~450 draw calls -> ~10 draw calls!)
    const batches = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; mats: THREE.Matrix4[] }>();
    const dummyObj = new THREE.Object3D();
    const addProp = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      key: string,
      x: number,
      y: number,
      z: number,
      sx = 1,
      sy = 1,
      sz = 1,
      ry = 0
    ) => {
      let b = batches.get(key);
      if (!b) {
        b = { geo, mat, mats: [] };
        batches.set(key, b);
      }
      dummyObj.position.set(x, y, z);
      dummyObj.rotation.set(0, ry, 0);
      dummyObj.scale.set(sx, sy, sz);
      dummyObj.updateMatrix();
      b.mats.push(dummyObj.matrix.clone());
    };

    for (const side of [-1, 1]) {
      const rackX = side * 6.95;
      const zMin = side > 0 ? -25.0 : -34.0;
      const zMax = 6.0;
      const faceIn = side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;

      for (const hy of shelfHeights) {
        const sg = new THREE.BoxGeometry(2.6, 0.20, zMax - zMin);
        assignCell(sg, rackX, hy, (zMin + zMax) * 0.5, false);
        const sm = new THREE.Mesh(sg, shelfWoodMat);
        sm.position.set(rackX, hy, (zMin + zMax) * 0.5);
        sm.receiveShadow = false;
        sm.castShadow = false;
        sm.frustumCulled = true;
        this.group.add(sm);
        // Steel front shelf edge lip & warm under-shelf accent LED strip!
        const lipX = rackX - side * 1.29;
        const lip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, zMax - zMin), rackMat);
        lip.position.set(lipX, hy, (zMin + zMax) * 0.5);
        lip.frustumCulled = true;
        this.group.add(lip);
        if (hy > 1.0 && hy < 9.0) {
          const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, zMax - zMin - 0.8), shelfLedMat);
          ledStrip.position.set(rackX - side * 0.85, hy - 0.11, (zMin + zMax) * 0.5);
          ledStrip.frustumCulled = true;
          this.group.add(ledStrip);
        }
      }

      for (let z = zMin; z <= zMax + 0.1; z += 6.2) {
        for (const dx of [-1.2, 1.2]) {
          const pg = new THREE.BoxGeometry(0.11, 13.5, 0.11);
          assignCell(pg, rackX + dx, 5.4, z, false);
          const pm = new THREE.Mesh(pg, rackMat);
          pm.position.set(rackX + dx, 5.4, z);
          pm.frustumCulled = false;
          this.group.add(pm);
        }
      }

      for (const hy of shelfHeights) {
        let z = zMin + 0.7;
        while (z < zMax - 0.7) {
          const r = rand();
          const xOff = rackX - side * (0.25 + rand() * 0.52);
          if (r < 0.36) {
            const isAmber = rand() < 0.65;
            const bMat = isAmber ? brownBottleMat : greenBottleMat;
            const lMat = isAmber ? labelMatA : labelMatB;
            const bKey = isAmber ? 'bottle-amber' : 'bottle-green';
            const lKey = isAmber ? 'label-a' : 'label-b';
            const n = 2 + Math.floor(rand() * 3);
            for (let k = 0; k < n; k++) {
              const bz = z + k * 0.58;
              const bx = xOff + (rand() - 0.5) * 0.34;
              const sc = 0.62 + rand() * 0.24;
              addProp(bottleGeo, bMat, bKey, bx, hy + 0.07, bz, sc, sc, sc);
              addProp(labelGeo, lMat, lKey, bx, hy + 0.07 + 0.82 * sc, bz, sc, sc, sc, faceIn + (rand() - 0.5) * 0.6);
            }
            z += n * 0.66 + 0.42;
          } else if (r < 0.64) {
            const count = 4 + Math.floor(rand() * 5);
            for (let k = 0; k < count; k++) {
              addProp(plateGeo, whiteMat, 'plate-white', xOff, hy + 0.12 + k * 0.11, z, 0.82, 0.85, 0.82);
            }
            z += 1.35 + rand() * 0.4;
          } else if (r < 0.86) {
            const rv = rand();
            const bMat = rv < 0.48 ? whiteMat : rv < 0.75 ? redMat : blueMat;
            const bKey = rv < 0.48 ? 'bowl-white' : rv < 0.75 ? 'bowl-red' : 'bowl-blue';
            const count = 2 + Math.floor(rand() * 3);
            const sc = 0.72 + rand() * 0.24;
            for (let k = 0; k < count; k++) {
              addProp(bowlGeo, bMat, bKey, xOff, hy + 0.07 + k * 0.22 * sc, z, sc, sc, sc);
            }
            z += 1.25 + rand() * 0.35;
          } else {
            const isCopper = rand() < 0.6;
            addProp(potGeo, isCopper ? copperMat : blueMat, isCopper ? 'pot-copper' : 'pot-blue', xOff, hy + 0.45, z, 0.76, 0.7 + rand() * 0.28, 0.76);
            z += 1.35 + rand() * 0.45;
          }
        }
      }
    }

    for (const { geo, mat, mats } of batches.values()) {
      if (!mats.length) continue;
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      mats.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = false;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      this.group.add(im);
    }
  }

  addHeroShelfProps(pack: PropPack): void {
    // Showcase real Sketchfab bowls & sake/whisky bottles along the visible front shelves
    const spots: [THREE.Group, number, number, number, number, number][] = [
      // Right foreground shelves (clearly visible on Title & Gameplay!)
      [pack.bowl, 6.25, 2.72, -1.6, 5.8, -0.4],
      [pack.bowl, 6.30, 2.72, -4.6, 5.4, 0.8],
      [pack.matcha, 6.20, 0.32, -2.6, 5.8, -1.2],
      [pack.sakeGreen, 6.35, 2.72, -3.1, 7.6, -1.35],
      [pack.whisky, 6.25, 5.22, -2.2, 6.8, -1.4],
      [pack.sakeGreen, 6.30, 5.22, -5.8, 7.2, -1.3],
      [pack.bowl, 6.28, 5.22, -8.8, 5.6, 0.5],
      [pack.whisky, 6.30, 2.72, -7.8, 6.6, -1.35],
      // Left foreground shelves
      [pack.bowl, -6.28, 2.72, -2.4, 5.8, 0.6],
      [pack.matcha, -6.22, 2.72, -5.2, 5.8, 1.3],
      [pack.sakeGreen, -6.32, 0.32, -3.2, 7.2, 1.35],
      [pack.whisky, -6.28, 5.22, -3.4, 6.8, 1.4],
      [pack.bowl, -6.30, 5.22, -6.6, 5.8, -0.5],
      [pack.sakeGreen, -6.32, 2.72, -8.6, 7.0, 1.3],
      [pack.whisky, -6.28, 2.72, -12.2, 6.6, 1.35],
    ];
    for (const [src, x, y, z, sc, ry] of spots) {
      const c = src.clone(true);
      c.scale.setScalar(sc);
      c.position.set(x, y, z);
      c.rotation.y = ry;
      this.group.add(c);
    }

    // Real Sketchfab hanging utensil rails mounted cleanly on backsplash behind the chef!
    for (const ux of [-3.6, 3.6]) {
      const ur = pack.utensils.clone(true);
      ur.scale.setScalar(4.2);
      ur.position.set(ux, 7.75, -47.95);
      this.group.add(ur);
    }
    // Single hero Sketchfab copper cookware set glowing on the back stove behind the chef
    const cp1 = pack.copperPots.clone(true);
    cp1.scale.setScalar(4.8);
    cp1.position.set(4.5, -0.72, -45.2);
    cp1.rotation.y = -0.6;
    this.group.add(cp1);
  }

  reset(): void {
    this.broken = -1;
    for (const c of this.cells) {
      c.at.set(0, 0, 0);
      c.turn.set(0, 0, 0, 1);
    }
    this.steamK.value = 1;
  }

  crack(): void {
    if (this.broken >= 0) return;
    this.broken = 0;
    const origin = new THREE.Vector3(0, 5.4, -40);
    this.cells.forEach((c, i) => {
      const dir = c.mid.clone().sub(origin);
      const len = Math.hypot(dir.x, dir.y) || 1;
      const a = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
      const b = Math.abs(Math.sin(i * 78.233) * 12543.123) % 1;
      c.wait = 0.04 + a * 0.22 + (c.mid.z > -30 ? 0.12 : 0);
      c.v.set((dir.x / len) * (0.7 + b * 1.1), (dir.y / len) * 0.8 + 0.25, (b - 0.5) * 1.4);
      c.spin.set((a - 0.5) * 0.11, (b - 0.5) * 0.1, (-dir.x / len) * (0.05 + a * 0.1));
    });
  }

  get cracked(): boolean {
    return this.broken >= 0;
  }

  beam(show: boolean): void {
    this.glow.visible = show;
  }

  step(dt: number, tofuZ: number, pixelH: number): void {
    this.timeU.value += dt;
    this.dust.position.z = tofuZ + 6;
    this.glow.position.z = tofuZ - 2;
    (this.dust.material as THREE.ShaderMaterial).uniforms.size.value = pixelH * 0.05;

    const fl = 0.85 + Math.sin(this.timeU.value * 19) * 0.12 + Math.sin(this.timeU.value * 31) * 0.06;
    for (const fm of this.flameMats) fm.opacity = fl;

    if (this.broken < 0) return;
    this.broken += dt;
    this.steamK.value = Math.max(0.12, 1 - this.broken);
    const q = new THREE.Quaternion();
    const axis = new THREE.Vector3();
    for (const c of this.cells.slice(1)) {
      const t = this.broken - c.wait;
      if (t <= 0) continue;
      const o = ease.out(t / 0.28);
      const drift = Math.max(0, t - 0.5);
      const push = o * 0.55 + drift * 0.16;
      const grav = -(Math.max(0, t - 1.4) ** 2) * (0.05 + Math.abs(c.spin.x) * 0.9) * (c.mid.y > 12 ? 0.12 : 1);
      c.at.copy(c.v).multiplyScalar(push);
      c.at.y += grav;
      axis.copy(c.spin).multiplyScalar(o * 0.5 + drift * 0.42);
      const ang = axis.length();
      q.setFromAxisAngle(ang ? axis.divideScalar(ang) : axis.set(0, 1, 0), ang);
      c.turn.copy(q);
    }
  }
}

export { CHEF_Z };
