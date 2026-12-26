import * as THREE from 'three';

function hash2(x: number, y: number, seed = 1): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vnoise(x: number, y: number, seed = 1): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 4, seed = 1): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x * freq, y * freq, seed + i * 17);
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function heightToNormal(height: Float32Array, w: number, h: number, strength = 2.0): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const at = (x: number, y: number) => height[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz);
      const i = (y * w + x) * 4;
      d[i] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      d[i + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      d[i + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function toTex(
  canvas: HTMLCanvasElement,
  opts: { color?: boolean; repeat?: boolean; aniso?: number; channel?: number } = {}
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = opts.aniso ?? 4;
  if (opts.channel !== undefined) tex.channel = opts.channel;
  tex.needsUpdate = true;
  return tex;
}

export interface TexturePack {
  board: THREE.CanvasTexture;
  board_n: THREE.CanvasTexture;
  board_m: THREE.CanvasTexture;
  boardlm: THREE.CanvasTexture;
  tofu: THREE.CanvasTexture;
  tofu_n: THREE.CanvasTexture;
  skin: THREE.CanvasTexture[];
  skin_n: THREE.CanvasTexture;
  skin_m: THREE.CanvasTexture;
  cloth: THREE.CanvasTexture[];
  cloth_n: THREE.CanvasTexture;
  cloth_m: THREE.CanvasTexture;
  eye: THREE.CanvasTexture;
  blade: THREE.CanvasTexture;
  blade_m: THREE.CanvasTexture;
  hair: THREE.CanvasTexture;
  tile: THREE.CanvasTexture;
  tile_n: THREE.CanvasTexture;
  woodWall: THREE.CanvasTexture;
  woodWall_n: THREE.CanvasTexture;
  stainless: THREE.CanvasTexture;
  soupWide: THREE.CanvasTexture;
  soupTall: THREE.CanvasTexture;
}

function makeBoardTextures(aniso: number) {
  const W = 512;
  const H = 512;
  const [colC, col] = makeCanvas(W, H);
  const [roughC, rough] = makeCanvas(W, H);
  const height = new Float32Array(W * H);

  const imgC = col.createImageData(W, H);
  const imgR = rough.createImageData(W, H);
  const planks = 5;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      const plankIdx = Math.floor(u * planks);
      const plankEdge = Math.min((u * planks) % 1, 1 - ((u * planks) % 1));
      const seam = Math.exp(-plankEdge * plankEdge * 900);
      const seed = plankIdx * 31 + 7;

      // Long hinoki grain with gentle cathedral rings
      const warp = fbm(u * 3.2, v * 1.4, 3, seed) * 0.25;
      const ring = Math.sin((u * 32 + warp * 9 + plankIdx * 2.1) * Math.PI);
      const fine = fbm(u * 90, v * 8, 3, seed + 5);
      const grain = 0.5 + 0.3 * ring + 0.2 * fine;

      // Subtle color warmth per plank (aged golden hinoki wood)
      const tint = (hash2(plankIdx, 1, 13) - 0.5) * 0.08;
      // Dark dampness & wear down the center running lane
      const center = Math.exp(-((u - 0.5) * (u - 0.5)) / 0.11);
      const wear = center * (0.2 + 0.14 * fbm(u * 6, v * 6, 3, 99));

      const r = Math.min(255, Math.max(0, (152 + grain * 38 + tint * 130 - wear * 38 - seam * 54)));
      const g = Math.min(255, Math.max(0, (108 + grain * 30 + tint * 100 - wear * 32 - seam * 42)));
      const b = Math.min(255, Math.max(0, (66 + grain * 20 + tint * 60 - wear * 22 - seam * 28)));

      const i = (y * W + x) * 4;
      imgC.data[i] = r;
      imgC.data[i + 1] = g;
      imgC.data[i + 2] = b;
      imgC.data[i + 3] = 255;

      const ro = Math.min(255, Math.max(42, 162 - grain * 26 - center * 98 + seam * 64));
      imgR.data[i] = imgR.data[i + 1] = imgR.data[i + 2] = ro;
      imgR.data[i + 3] = 255;

      height[y * W + x] = grain * 0.35 - seam * 0.8;
    }
  }
  col.putImageData(imgC, 0, 0);
  rough.putImageData(imgR, 0, 0);

  // Add hundreds of authentic knife score marks along the cutting board
  const drawScore = (x0: number, y0: number, x1: number, y1: number, alpha: number, width: number) => {
    col.strokeStyle = `rgba(54,32,16,${alpha})`;
    col.lineWidth = width;
    col.beginPath();
    col.moveTo(x0, y0);
    col.lineTo(x1, y1);
    col.stroke();

    col.strokeStyle = `rgba(220,185,138,${alpha * 0.28})`;
    col.lineWidth = width * 0.6;
    col.beginPath();
    col.moveTo(x0 + 0.8, y0 + 0.8);
    col.lineTo(x1 + 0.8, y1 + 0.8);
    col.stroke();

    rough.strokeStyle = `rgba(225,225,225,${alpha * 0.7})`;
    rough.lineWidth = width;
    rough.beginPath();
    rough.moveTo(x0, y0);
    rough.lineTo(x1, y1);
    rough.stroke();

    // Carve into heightfield
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let s = 0; s <= steps; s++) {
      const t = s / Math.max(1, steps);
      const px = Math.round(x0 + (x1 - x0) * t) & (W - 1);
      const py = Math.round(y0 + (y1 - y0) * t) & (H - 1);
      height[py * W + px] -= alpha * 0.75;
    }
  };

  for (let i = 0; i < 420; i++) {
    const cx = W * (0.14 + hash2(i, 1, 21) * 0.72);
    const cy = hash2(i, 2, 21) * H;
    const len = 18 + hash2(i, 3, 21) * 145;
    const ang = (hash2(i, 4, 21) - 0.5) * 1.15 + (i % 7 === 0 ? 0.45 : 0);
    const dx = Math.cos(ang) * len * 0.5;
    const dy = Math.sin(ang) * len * 0.5;
    const alpha = 0.08 + hash2(i, 5, 21) * 0.22;
    const width = 0.5 + hash2(i, 6, 21) * 1.1;
    drawScore(cx - dx, cy - dy, cx + dx, cy + dy, alpha, width);
  }

  // Board lightmap: warm overhead pendant light pools along the board
  const [lmC, lm] = makeCanvas(256, 512);
  lm.fillStyle = '#1c1510';
  lm.fillRect(0, 0, 256, 512);
  const pools = [0.16, 0.44, 0.72, 0.92];
  for (const py of pools) {
    const g = lm.createRadialGradient(128, py * 512, 8, 128, py * 512, 140);
    g.addColorStop(0, 'rgba(255,216,172,0.40)');
    g.addColorStop(0.55, 'rgba(180,136,92,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    lm.fillStyle = g;
    lm.fillRect(0, 0, 256, 512);
  }
  // Subtle edge vignette along X
  const gx = lm.createLinearGradient(0, 0, 256, 0);
  gx.addColorStop(0, 'rgba(10,8,6,0.55)');
  gx.addColorStop(0.18, 'rgba(0,0,0,0)');
  gx.addColorStop(0.82, 'rgba(0,0,0,0)');
  gx.addColorStop(1, 'rgba(10,8,6,0.55)');
  lm.fillStyle = gx;
  lm.fillRect(0, 0, 256, 512);

  return {
    board: toTex(colC, { color: true, repeat: true, aniso }),
    board_n: toTex(heightToNormal(height, W, H, 2.8), { repeat: true, aniso: Math.min(4, aniso) }),
    board_m: toTex(roughC, { repeat: true, aniso: Math.min(4, aniso) }),
    boardlm: toTex(lmC, { channel: 1 }),
  };
}

function makeTofuTextures(aniso: number) {
  const S = 256;
  const [colC, col] = makeCanvas(S, S);
  const height = new Float32Array(S * S);
  const img = col.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const soft = fbm(u * 9, v * 9, 4, 41);
      const micro = fbm(u * 38, v * 38, 2, 77);
      const pore = Math.max(0, 0.42 - fbm(u * 26, v * 26, 2, 113)) * 1.4;
      const h = soft * 0.45 + micro * 0.25 - pore * 0.85;
      height[y * S + x] = h;

      const base = 242 + (soft - 0.5) * 14 - pore * 22;
      const i = (y * S + x) * 4;
      img.data[i] = Math.min(255, Math.max(0, base + 4));
      img.data[i + 1] = Math.min(255, Math.max(0, base - 2));
      img.data[i + 2] = Math.min(255, Math.max(0, base - 16));
      img.data[i + 3] = 255;
    }
  }
  col.putImageData(img, 0, 0);

  return {
    tofu: toTex(colC, { color: true, repeat: true, aniso }),
    tofu_n: toTex(heightToNormal(height, S, S, 1.35), { repeat: true, aniso: Math.min(4, aniso) }),
  };
}

function makeSkinTextures(aniso: number) {
  const S = 256;
  const palettes: [string, string][] = [
    ['#e8c0a2', '#c89270'], // Head Chef: warm natural Japanese master
    ['#dec7b6', '#b89a84'], // Iaido: pale cool stoic swordsman
    ['#e2b494', '#ba8260'], // Triple: weathered energetic veteran
  ];
  const height = new Float32Array(S * S);
  const [roughC, rough] = makeCanvas(S, S);
  const rImg = rough.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const pore = fbm(u * 40, v * 40, 3, 55);
      const broad = fbm(u * 6, v * 6, 3, 66);
      height[y * S + x] = broad * 0.4 + pore * 0.25;
      const rv = Math.round(135 + (pore - 0.5) * 40 + (broad - 0.5) * 20);
      const i = (y * S + x) * 4;
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rv;
      rImg.data[i + 3] = 255;
    }
  }
  rough.putImageData(rImg, 0, 0);

  const skins = palettes.map(([hi, lo], idx) => {
    const [c, ctx] = makeCanvas(S, S);
    const g = ctx.createRadialGradient(S * 0.5, S * 0.4, 20, S * 0.5, S * 0.5, S * 0.65);
    g.addColorStop(0, hi);
    g.addColorStop(1, lo);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    for (let k = 0; k < 200; k++) {
      const x = hash2(k, 1, idx + 3) * S;
      const y = hash2(k, 2, idx + 3) * S;
      ctx.fillStyle = `rgba(120,55,40,${0.03 + hash2(k, 3, idx) * 0.04})`;
      ctx.beginPath();
      ctx.arc(x, y, 4 + hash2(k, 4, idx) * 14, 0, Math.PI * 2);
      ctx.fill();
    }
    return toTex(c, { color: true, repeat: true, aniso });
  });

  return {
    skin: skins,
    skin_n: toTex(heightToNormal(height, S, S, 1.4), { repeat: true, aniso: Math.min(4, aniso) }),
    skin_m: toTex(roughC, { repeat: true, aniso: Math.min(4, aniso) }),
  };
}

function makeClothTextures(aniso: number) {
  const S = 256;
  const height = new Float32Array(S * S);
  const [roughC, rough] = makeCanvas(S, S);
  const rImg = rough.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const weave = ((x & 1) === (y & 1) ? 0.08 : -0.08);
      const fold = fbm(x / 52, y / 30, 3, 19) * 0.65;
      height[y * S + x] = weave * 0.22 + fold;
      const rv = Math.round(212 + fold * 28 - weave * 10);
      const i = (y * S + x) * 4;
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = Math.min(255, Math.max(150, rv));
      rImg.data[i + 3] = 255;
    }
  }
  rough.putImageData(rImg, 0, 0);

  const schemes: [string, string, string][] = [
    ['#eae4d8', '#d4cdc0', '#585046'], // Itacho: crisp cream chef coat
    ['#23293a', '#161b29', '#4a556e'], // Iaido: deep indigo samue
    ['#362f2c', '#1f1b19', '#6e5c4e'], // Triple: dark slate/charcoal coat
  ];

  const cloths = schemes.map(([base, shade, accent], idx) => {
    const [c, ctx] = makeCanvas(S, S);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, S, S);
    // Very subtle fabric grain without moire
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = i % 2 ? shade : accent;
      ctx.globalAlpha = 0.045;
      ctx.fillRect(hash2(i, 1, idx + 11) * S, hash2(i, 2, idx + 11) * S, 12 + hash2(i, 3, idx) * 28, 2);
    }
    ctx.globalAlpha = 1;
    // Soft vertical drape fold shading
    for (let i = 0; i < 6; i++) {
      const fx = ((i + 0.5) / 6) * S;
      const fg = ctx.createLinearGradient(fx - 18, 0, fx + 18, 0);
      fg.addColorStop(0, 'rgba(0,0,0,0)');
      fg.addColorStop(0.5, i % 2 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)');
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(fx - 18, 0, 36, S);
    }
    const g = ctx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, 'rgba(255,255,255,0.06)');
    g.addColorStop(0.7, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.16)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    return toTex(c, { color: true, repeat: true, aniso });
  });

  return {
    cloth: cloths,
    cloth_n: toTex(heightToNormal(height, S, S, 0.85), { repeat: true, aniso: Math.min(4, aniso) }),
    cloth_m: toTex(roughC, { repeat: true, aniso: Math.min(4, aniso) }),
  };
}

function makeEyeTexture(aniso: number) {
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#efe9df';
  ctx.fillRect(0, 0, S, S);
  // Subtle sclera veins near edges
  const rg = ctx.createRadialGradient(S / 2, S / 2, S * 0.24, S / 2, S / 2, S * 0.52);
  rg.addColorStop(0, 'rgba(245,240,232,0)');
  rg.addColorStop(1, 'rgba(180,145,130,0.35)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, S, S);
  // Dark fierce iris (slightly larger & warmer espresso-black)
  const ig = ctx.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S * 0.28);
  ig.addColorStop(0, '#070606');
  ig.addColorStop(0.52, '#140e0a');
  ig.addColorStop(0.88, '#382214');
  ig.addColorStop(1, '#0c0806');
  ctx.fillStyle = ig;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.28, 0, Math.PI * 2);
  ctx.fill();
  // Catchlight
  ctx.fillStyle = 'rgba(255,244,225,0.88)';
  ctx.beginPath();
  ctx.arc(S * 0.43, S * 0.42, S * 0.042, 0, Math.PI * 2);
  ctx.fill();
  return toTex(c, { color: true, aniso });
}

function makeBladeTextures(aniso: number) {
  const W = 256;
  const H = 64;
  const [c, ctx] = makeCanvas(W, H);
  const [m, mtx] = makeCanvas(W, H);

  // Satin brushed steel upper body -> bright mirror hamon edge
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#8d96a1');
  g.addColorStop(0.55, '#b9c4d1');
  g.addColorStop(0.68, '#d4dde8');
  g.addColorStop(0.8, '#8d99a6');
  g.addColorStop(0.88, '#eef4fb');
  g.addColorStop(1, '#ffffff');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const mg = mtx.createLinearGradient(0, 0, 0, H);
  mg.addColorStop(0, '#787878');
  mg.addColorStop(0.62, '#5a5a5a');
  mg.addColorStop(0.84, '#242424');
  mg.addColorStop(1, '#101010');
  mtx.fillStyle = mg;
  mtx.fillRect(0, 0, W, H);

  // Brushed horizontal streaks
  for (let i = 0; i < 180; i++) {
    const y = hash2(i, 1, 91) * H * 0.72;
    const v = 130 + hash2(i, 2, 91) * 90;
    ctx.fillStyle = `rgba(${v},${v + 5},${v + 12},0.16)`;
    ctx.fillRect(0, y, W, 0.7);
  }
  // Wavy kasumi / hamon temper line
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 4) {
    const y = H * 0.7 + Math.sin(x * 0.085) * 3.5 + Math.sin(x * 0.21) * 1.4;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  return {
    blade: toTex(c, { color: true, aniso }),
    blade_m: toTex(m, { aniso: Math.min(4, aniso) }),
  };
}

function makeHairTexture() {
  const [c, ctx] = makeCanvas(128, 64);
  ctx.fillStyle = '#8a8a8a';
  ctx.fillRect(0, 0, 128, 64);
  for (let i = 0; i < 260; i++) {
    const v = (60 + Math.random() * 150) | 0;
    ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
    ctx.fillRect(Math.random() * 128, 0, 0.6 + Math.random() * 1.3, 64);
  }
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.1)');
  g.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 64);
  return toTex(c, { color: true, repeat: true });
}

function makeTileTextures(aniso: number) {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  const height = new Float32Array(S * S);
  const rows = 8;
  const cols = 4;
  const th = S / rows;
  const tw = S / cols;

  ctx.fillStyle = '#181412';
  ctx.fillRect(0, 0, S, S);

  for (let r = 0; r < rows; r++) {
    const ox = (r % 2) * (tw * 0.5);
    for (let cl = -1; cl <= cols; cl++) {
      const x = cl * tw + ox;
      const y = r * th;
      const shade = 0.8 + hash2(cl + 10, r + 3, 5) * 0.35;
      const rr = Math.round(44 * shade);
      const gg = Math.round(39 * shade);
      const bb = Math.round(35 * shade);
      ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
      ctx.fillRect(x + 2, y + 2, tw - 4, th - 4);
      ctx.fillStyle = `rgba(255,220,180,0.05)`;
      ctx.fillRect(x + 2, y + 2, tw - 4, 2);
      ctx.fillStyle = `rgba(0,0,0,0.22)`;
      ctx.fillRect(x + 2, y + th - 4, tw - 4, 2);
    }
  }
  for (let y = 0; y < S; y++) {
    const r = Math.floor(y / th);
    const py = y % th;
    const ox = (r % 2) * (tw * 0.5);
    for (let x = 0; x < S; x++) {
      const px = (x + S - ox) % tw;
      const isGrout = py < 2 || py > th - 3 || px < 2 || px > tw - 3;
      height[y * S + x] = isGrout ? 0.0 : 0.75 + fbm(x * 0.06, y * 0.06, 2, 3) * 0.1;
    }
  }
  return {
    tile: toTex(c, { color: true, repeat: true, aniso }),
    tile_n: toTex(heightToNormal(height, S, S, 2.2), { repeat: true, aniso: Math.min(4, aniso) }),
  };
}

function makeWoodWallTextures(aniso: number) {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  const height = new Float32Array(S * S);
  const img = ctx.createImageData(S, S);
  const slats = 8;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const s = Math.floor(u * slats);
      const edge = Math.min((u * slats) % 1, 1 - ((u * slats) % 1));
      const seam = Math.exp(-edge * edge * 500);
      const grain = fbm(u * 40, v * 5, 3, s * 17);
      const tint = (hash2(s, 3, 29) - 0.5) * 14;
      const i = (y * S + x) * 4;
      img.data[i] = Math.max(0, 48 + grain * 26 + tint - seam * 34);
      img.data[i + 1] = Math.max(0, 32 + grain * 18 + tint * 0.7 - seam * 24);
      img.data[i + 2] = Math.max(0, 20 + grain * 11 + tint * 0.5 - seam * 15);
      img.data[i + 3] = 255;
      height[y * S + x] = grain * 0.35 - seam * 0.85;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    woodWall: toTex(c, { color: true, repeat: true, aniso }),
    woodWall_n: toTex(heightToNormal(height, S, S, 2.2), { repeat: true, aniso: Math.min(4, aniso) }),
  };
}

function makeStainlessTexture(aniso: number) {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#5a6066';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const v = 70 + hash2(i, 1, 77) * 58;
    ctx.fillStyle = `rgba(${v},${v + 3},${v + 6},0.22)`;
    ctx.fillRect(0, hash2(i, 2, 77) * 256, 256, 0.8);
  }
  return toTex(c, { color: true, repeat: true, aniso });
}

function makeSoupTexture(w: number, h: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(w, h);
  // Warm dark table background
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.58, w * 0.08, w * 0.5, h * 0.55, Math.max(w, h) * 0.7);
  bg.addColorStop(0, '#2a1c12');
  bg.addColorStop(1, '#0c0806');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * (h > w ? 0.44 : 0.58);
  const rx = Math.min(w, h) * (h > w ? 0.4 : 0.36);
  const ry = rx * (h > w ? 0.78 : 0.62);

  // Lacquer bowl outer rim
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy + ry * 0.14, rx * 1.08, ry * 1.12, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#120a07';
  ctx.fill();
  ctx.lineWidth = Math.max(6, rx * 0.075);
  ctx.strokeStyle = '#6c1f13';
  ctx.stroke();

  // Warm vermilion inner lacquer rim
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 1.02, ry * 1.02, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#5c180f';
  ctx.fill();
  ctx.restore();

  // Clip to soup surface
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.94, ry * 0.94, 0, 0, Math.PI * 2);
  ctx.clip();

  // Rich swirling savory golden broth
  const broth = ctx.createRadialGradient(cx - rx * 0.18, cy - ry * 0.2, rx * 0.05, cx, cy, rx * 1.05);
  broth.addColorStop(0, '#c88136');
  broth.addColorStop(0.55, '#924b1d');
  broth.addColorStop(1, '#4f2209');
  ctx.fillStyle = broth;
  ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);

  // Savory broth swirl clouds
  for (let i = 0; i < 42; i++) {
    const a = hash2(i, 1, 301) * Math.PI * 2;
    const rad = Math.sqrt(hash2(i, 2, 301)) * rx * 0.72;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad * (ry / rx);
    const rg = ctx.createRadialGradient(px, py, 2, px, py, rx * (0.12 + hash2(i, 3, 301) * 0.2));
    rg.addColorStop(0, i % 3 === 0 ? 'rgba(220,165,92,0.22)' : 'rgba(62,30,10,0.24)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
  }

  // Dark wakame seaweed curls
  for (let i = 0; i < 9; i++) {
    const a = hash2(i, 1, 405) * Math.PI * 2;
    const rad = (0.18 + hash2(i, 2, 405) * 0.52) * rx;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad * (ry / rx);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(hash2(i, 3, 405) * Math.PI);
    ctx.fillStyle = 'rgba(20,38,18,0.78)';
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.11, ry * 0.055, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Diced silken tofu cubes floating on top
  for (let i = 0; i < 16; i++) {
    const a = hash2(i, 1, 505) * Math.PI * 2;
    const rad = Math.sqrt(hash2(i, 2, 505)) * rx * 0.72;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad * (ry / rx);
    const sz = rx * (0.075 + hash2(i, 3, 505) * 0.055);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate((hash2(i, 4, 505) - 0.5) * 1.6);
    // Submerged shadow
    ctx.fillStyle = 'rgba(38,18,6,0.45)';
    ctx.fillRect(-sz * 0.5, -sz * 0.42, sz, sz * 0.85);
    // Creamy tofu top
    ctx.fillStyle = '#efe5d0';
    ctx.fillRect(-sz * 0.52, -sz * 0.55, sz * 0.96, sz * 0.74);
    ctx.fillStyle = '#fff9ec';
    ctx.fillRect(-sz * 0.52, -sz * 0.55, sz * 0.96, sz * 0.28);
    ctx.restore();
  }

  // Chopped green scallions (negi)
  for (let i = 0; i < 18; i++) {
    const a = hash2(i, 1, 606) * Math.PI * 2;
    const rad = Math.sqrt(hash2(i, 2, 606)) * rx * 0.65;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad * (ry / rx);
    const r0 = rx * (0.032 + hash2(i, 3, 606) * 0.02);
    ctx.strokeStyle = i % 3 === 0 ? '#78a845' : '#4d822a';
    ctx.lineWidth = r0 * 0.65;
    ctx.beginPath();
    ctx.ellipse(px, py, r0, r0 * 0.65, hash2(i, 4, 606) * 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Soft glossy highlight across liquid
  const hi = ctx.createRadialGradient(cx - rx * 0.34, cy - ry * 0.38, 4, cx - rx * 0.34, cy - ry * 0.38, rx * 0.42);
  hi.addColorStop(0, 'rgba(255,235,205,0.28)');
  hi.addColorStop(1, 'rgba(255,235,205,0)');
  ctx.fillStyle = hi;
  ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
  ctx.restore();

  return toTex(c, { color: true });
}

export function createTextures(maxAniso: number): TexturePack {
  const board = makeBoardTextures(maxAniso);
  const tofu = makeTofuTextures(maxAniso);
  const skin = makeSkinTextures(maxAniso);
  const cloth = makeClothTextures(maxAniso);
  const blade = makeBladeTextures(maxAniso);
  const tile = makeTileTextures(maxAniso);
  const woodWall = makeWoodWallTextures(maxAniso);

  return {
    ...board,
    ...tofu,
    ...skin,
    ...cloth,
    ...blade,
    eye: makeEyeTexture(maxAniso),
    hair: makeHairTexture(),
    ...tile,
    ...woodWall,
    stainless: makeStainlessTexture(maxAniso),
    soupWide: makeSoupTexture(1024, 576),
    soupTall: makeSoupTexture(640, 1024),
  };
}

