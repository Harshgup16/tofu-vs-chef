import * as THREE from 'three';

const QUAD_V = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const NOISE_F = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 o;
float h(vec2 p, float P) {
  p = mod(p, P);
  p = fract(p * vec2(0.1031, 0.1030) + P * 0.013);
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x * 37.7);
}
float vn(vec2 p, float P) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(h(i, P), h(i + vec2(1.0, 0.0), P), f.x),
    mix(h(i + vec2(0.0, 1.0), P), h(i + vec2(1.0, 1.0), P), f.x),
    f.y
  );
}
float cell(vec2 p, float P) {
  vec2 i = floor(p), f = fract(p);
  float d = 9.0;
  for (int y = -1; y < 2; y++) {
    for (int x = -1; x < 2; x++) {
      vec2 g = vec2(x, y), c = i + g;
      vec2 r = g + vec2(h(c, P), h(c + 17.3, P)) - f;
      d = min(d, dot(r, r));
    }
  }
  return sqrt(d);
}
void main() {
  float a = 0.0, b = 0.0, w = 0.5, P = 6.0;
  for (int i = 0; i < 8; i++) {
    a += w * vn(vUv * P + float(i) * 3.7, P);
    float r = 1.0 - abs(vn(vUv * P + float(i) * 9.1 + 5.0, P) * 2.0 - 1.0);
    b += w * r * r;
    w *= 0.5;
    P *= 2.0;
  }
  float c = cell(vUv * 14.0, 14.0) * 0.6 + cell(vUv * 37.0, 37.0) * 0.4;
  o = vec4(a, b, c, h(floor(vUv * 1024.0), 1024.0));
}`;

/** GPU-baked 1024x1024 seamless 4-channel noise atlas (R=fBM, G=ridged, B=Voronoi, A=hash) */
export function bakeNoiseAtlas(renderer: THREE.WebGLRenderer): THREE.Texture {
  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  renderer.autoClear = false;

  const isHalf =
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float');
  const rt = new THREE.WebGLRenderTarget(1024, 1024, {
    type: isHalf ? THREE.HalfFloatType : THREE.UnsignedByteType,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  });

  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: 'in vec3 position; in vec2 uv; out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: NOISE_F,
      depthTest: false,
      depthWrite: false,
    })
  );
  scene.add(quad);
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  renderer.setRenderTarget(prevTarget);
  renderer.autoClear = prevAutoClear;

  quad.geometry.dispose();
  (quad.material as THREE.Material).dispose();
  // Unused reference guard
  void QUAD_V;
  return rt.texture;
}

/** Generate high-detail Japanese washi calligraphy sake bottle label texture */
export function makeSakeLabelTexture(title: string, sub: string, warm = true): THREE.CanvasTexture {
  const W = 512;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  // Aged washi cream paper base
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, warm ? '#e6dac0' : '#dfd9cc');
  bg.addColorStop(0.5, warm ? '#ede2cb' : '#eae4d8');
  bg.addColorStop(1, warm ? '#d7c7a8' : '#d2cab8');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle washi mulberry fibers
  let seed = warm ? 42 : 99;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 650; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const len = 8 + rnd() * 34;
    const ang = rnd() * Math.PI * 2;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255,252,244,0.38)' : 'rgba(130,104,72,0.14)';
    ctx.lineWidth = 0.6 + rnd() * 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Subtle tea-stain aging vignette around edges
  const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.25, W * 0.5, H * 0.5, W * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(92,66,38,0.22)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  // Fine double ink frame
  ctx.strokeStyle = 'rgba(28,22,18,0.72)';
  ctx.lineWidth = 5;
  ctx.strokeRect(24, 28, W - 48, H - 56);
  ctx.lineWidth = 2;
  ctx.strokeRect(34, 38, W - 68, H - 76);

  // Gold crest bar at top
  ctx.fillStyle = warm ? 'rgba(154,118,52,0.65)' : 'rgba(56,64,78,0.65)';
  ctx.fillRect(W * 0.34, 52, W * 0.32, 6);

  // Bold vintage English label title
  ctx.fillStyle = '#181310';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 84px Georgia, "Times New Roman", serif';
  ctx.fillText(title, W * 0.5, 200);

  // Thin rule
  ctx.fillStyle = 'rgba(32,26,22,0.55)';
  ctx.fillRect(W * 0.22, 260, W * 0.56, 3);

  // Secondary subtitle
  ctx.fillStyle = 'rgba(32,26,22,0.85)';
  ctx.font = '700 28px Georgia, serif';
  ctx.fillText(sub, W * 0.5, 308);

  // Tiny red wax seal stamp
  ctx.fillStyle = '#a82218';
  ctx.fillRect(368, 366, 56, 56);
  ctx.strokeStyle = '#efe2c8';
  ctx.lineWidth = 3;
  ctx.strokeRect(374, 372, 44, 44);
  ctx.fillStyle = '#efe2c8';
  ctx.font = '900 28px Georgia, serif';
  ctx.fillText(warm ? 'R' : 'H', 396, 396);

  // Small horizontal vintage line
  ctx.fillStyle = 'rgba(40,32,26,0.65)';
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillText(warm ? 'SMALL BATCH · EST. 1984' : 'AGED CASK · CLASSIC', W * 0.5, 456);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

