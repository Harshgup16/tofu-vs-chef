import * as THREE from 'three';

const VERT = /* glsl */ `
in vec3 position;
out vec2 uv;
void main() {
  uv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const HEAD = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 uv;
out vec4 o;`;

const DOWN_FRAG = /* glsl */ `${HEAD}
uniform sampler2D t;
uniform vec2 px;
uniform float cut;
vec3 s(vec2 d) {
  vec3 c = clamp(texture(t, uv + d * px).rgb, 0.0, 40.0);
  if (cut > 0.0) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(cut * 0.55, cut * 1.5, l);
    c /= 1.0 + max(c.r, max(c.g, c.b)) * 0.055;
  }
  return c;
}
void main() {
  vec3 a = s(vec2(0.0)) * 0.125;
  a += (s(vec2(-1.0, -1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0, 1.0))) * 0.125;
  a += (s(vec2(-2.0, -2.0)) + s(vec2(2.0, -2.0)) + s(vec2(-2.0, 2.0)) + s(vec2(2.0, 2.0))) * 0.03125;
  a += (s(vec2(0.0, -2.0)) + s(vec2(0.0, 2.0)) + s(vec2(-2.0, 0.0)) + s(vec2(2.0, 0.0))) * 0.0625;
  o = vec4(a, 1.0);
}`;

const UP_FRAG = /* glsl */ `${HEAD}
uniform sampler2D t, b;
uniform vec2 px;
uniform float k;
void main() {
  vec3 a = texture(t, uv).rgb * 4.0;
  a += (texture(t, uv + vec2(px.x, 0.0)).rgb + texture(t, uv - vec2(px.x, 0.0)).rgb +
        texture(t, uv + vec2(0.0, px.y)).rgb + texture(t, uv - vec2(0.0, px.y)).rgb) * 2.0;
  a += texture(t, uv + px).rgb + texture(t, uv - px).rgb +
       texture(t, uv + vec2(px.x, -px.y)).rgb + texture(t, uv + vec2(-px.x, px.y)).rgb;
  o = vec4(texture(b, uv).rgb + a / 16.0 * k, 1.0);
}`;

// Subtle horizontal blue anamorphic streak from three-swords/src/engine.js
const STREAK_FRAG = /* glsl */ `${HEAD}
uniform sampler2D t;
uniform float w;
void main() {
  vec3 c = vec3(0.0);
  float W = 0.0;
  for (int i = -6; i <= 6; i++) {
    float x = float(i);
    float wt = exp(-x * x * 0.085);
    vec3 s = max(texture(t, uv + vec2(x * w, 0.0)).rgb - vec3(1.8), 0.0);
    c += s * wt;
    W += wt;
  }
  o = vec4(c / W, 1.0);
}`;

// Separable quarter-res scene-color blur for peripheral / miniature edge softening
// (reads full scene color rt, NOT bright-pass bloom chain!)
const BLUR_FRAG = /* glsl */ `${HEAD}
uniform sampler2D t;
uniform vec2 dir;
void main() {
  vec3 c = clamp(texture(t, uv).rgb, 0.0, 24.0) * 0.227027;
  c += (clamp(texture(t, uv + dir * 1.3846).rgb, 0.0, 24.0) +
        clamp(texture(t, uv - dir * 1.3846).rgb, 0.0, 24.0)) * 0.316216;
  c += (clamp(texture(t, uv + dir * 3.2308).rgb, 0.0, 24.0) +
        clamp(texture(t, uv - dir * 3.2308).rgb, 0.0, 24.0)) * 0.070270;
  o = vec4(c, 1.0);
}`;

const FINAL_FRAG = /* glsl */ `${HEAD}
uniform sampler2D t, b, st, dof;
uniform float time, split, dark, gain, warm, calm, raw, dofK;
uniform vec2 size;
const mat3 I = mat3(
  0.856627153315983, 0.137318972929847, 0.11189821299995,
  0.0951212405381588, 0.761241990602591, 0.0767994186031903,
  0.0482516061458583, 0.101439036467562, 0.811302368396859
);
const mat3 O = mat3(
  1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
  -0.11060664309660323, 1.157823702216272, -0.11060664309660294,
  -0.016493938717834573, -0.016493938717834257, 1.2519364065950405
);
const mat3 A = mat3(
  0.6274, 0.0691, 0.0164,
  0.3293, 0.9195, 0.088,
  0.0433, 0.0113, 0.8956
);
const mat3 B = mat3(
  1.6605, -0.1246, -0.0182,
  -0.5876, 1.1329, -0.1006,
  -0.0728, -0.0083, 1.1187
);
vec3 curve(vec3 x) {
  vec3 a = x * x, b = a * a;
  return 15.5 * b * a - 40.14 * b * x + 31.96 * b - 6.868 * a * x + 0.4298 * a + 0.1191 * x - 0.00232;
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec3 at(vec2 u) { return texture(t, u).rgb; }
void main() {
  vec2 c = uv - 0.5;
  float r = dot(c * vec2(1.0, size.y / size.x > 1.2 ? 0.8 : 1.0), c);
  float fx = 1.0 - calm * 0.65;
  vec2 u = 0.5 + c * (1.0 - 0.012 * r * fx);
  float s = split * (0.35 + r * 3.0) + 0.003 * r * fx;
  vec3 h = s > 0.0001 ? vec3(at(u - c * s).r, at(u).g, at(u + c * s).b) : at(u);

  // Gameplay-safe peripheral tilt-shift blur: keeps center cutting lane, paneer, slash tells & chef 100% sharp
  if (dofK > 0.001 && raw < 0.99) {
    float asp = size.x / max(size.y, 1.0);
    vec2 dc = (u - vec2(0.5, 0.48)) * vec2(asp > 1.0 ? 1.05 : 0.85, asp > 1.0 ? 0.92 : 0.65);
    float lane = smoothstep(0.17, 0.44, abs(u.x - 0.5));
    float edge = smoothstep(0.26, 0.56, length(dc)) * mix(0.35, 1.0, lane);
    float blurAmt = edge * dofK * (1.0 - raw) * (1.0 - calm * 0.45);
    if (blurAmt > 0.004) {
      h = mix(h, texture(dof, u).rgb, blurAmt);
    }
  }

  vec3 bloom = texture(b, u).rgb;
  h += bloom * 0.055;
  // three-swords warm red-orange film halation around bright slashes & ceiling tube
  h += max(bloom - 0.6, 0.0) * vec3(1.0, 0.22, 0.05) * 0.075 * fx;
  // subtle horizontal cool blue anamorphic glint
  h += texture(st, u).rgb * vec3(0.30, 0.56, 1.0) * 0.065 * fx;

  h *= gain * mix(1.0, 1.0 - smoothstep(0.10, 0.62, r) * 0.72, 1.0) * (1.0 - dark);
  h *= mix(vec3(1.0), vec3(1.10, 0.98, 0.84), warm);
  vec3 plain = max(h, 0.0);
  h = I * (A * max(h, 0.0));
  h = clamp((log2(max(h, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  h = curve(h);
  h = pow(max(h, 0.0), vec3(1.22)) * 1.03;
  float l = dot(h, vec3(0.2126, 0.7152, 0.0722));
  h = l + (h - l) * 1.16;
  h = B * pow(max(O * h, 0.0), vec3(2.2));
  h = clamp(mix(h, plain, raw), 0.0, 1.0);
  h = mix(12.92 * h, 1.055 * pow(max(h, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, h));
  h += (hash(gl_FragCoord.xy + fract(time) * 917.0) - 0.5) * (0.026 * (1.0 - calm) + 0.006) * (1.0 - l * 0.6);
  o = vec4(h, 1.0);
}`;

export class PostPipeline {
  gl: THREE.WebGLRenderer;
  maxAniso: number;
  scale = 1;
  private rt: THREE.WebGLRenderTarget | null = null;
  private chain: THREE.WebGLRenderTarget[] = [];
  private ups: THREE.WebGLRenderTarget[] = [];
  private stA: THREE.WebGLRenderTarget | null = null;
  private stB: THREE.WebGLRenderTarget | null = null;
  private dofA: THREE.WebGLRenderTarget | null = null;
  private dofB: THREE.WebGLRenderTarget | null = null;
  private useStreak = true;
  private useDof = true;
  private dofK = 0.62;
  private blackTex: THREE.DataTexture;
  private downMat: THREE.RawShaderMaterial;
  private upMat: THREE.RawShaderMaterial;
  private strMat: THREE.RawShaderMaterial;
  private blurMat: THREE.RawShaderMaterial;
  private finalMat: THREE.RawShaderMaterial;
  private tri: THREE.Mesh;
  private flat = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private type: THREE.TextureDataType;
  private w = 1;
  private h = 1;
  private made = '';
  u: Record<string, THREE.IUniform>;

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.info.autoReset = false;

    const ext = this.gl.extensions;
    this.type =
      ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float')
        ? THREE.HalfFloatType
        : THREE.UnsignedByteType;
    this.maxAniso = Math.min(8, this.gl.capabilities.getMaxAnisotropy());
    this.blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.blackTex.needsUpdate = true;

    const makeMat = (frag: string, uniforms: Record<string, unknown>) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: frag,
        uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      });

    this.downMat = makeMat(DOWN_FRAG, { t: null, px: new THREE.Vector2(), cut: 0 });
    this.upMat = makeMat(UP_FRAG, { t: null, b: null, px: new THREE.Vector2(), k: 1 });
    this.strMat = makeMat(STREAK_FRAG, { t: null, w: 0.015 });
    this.blurMat = makeMat(BLUR_FRAG, { t: null, dir: new THREE.Vector2() });
    this.finalMat = makeMat(FINAL_FRAG, {
      t: null,
      b: null,
      st: null,
      dof: null,
      dofK: 0,
      time: 0,
      split: 0,
      dark: 0,
      gain: 1,
      warm: 0,
      calm: 0,
      raw: 0,
      size: new THREE.Vector2(1, 1),
    });
    this.u = this.finalMat.uniforms;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.tri = new THREE.Mesh(geo, this.finalMat);
    this.tri.frustumCulled = false;
    this.flat.add(this.tri);
  }

  private openMain(w: number, h: number, samples: number, allowByte: boolean): THREE.WebGLRenderTarget {
    const gl = this.gl.getContext() as WebGL2RenderingContext;
    const isHalf = this.type === THREE.HalfFloatType;
    const maxSamples = (fmt: number) => {
      const list = gl.getInternalformatParameter?.(gl.RENDERBUFFER, fmt, gl.SAMPLES);
      if (!list) return 0;
      return Math.max(0, ...Array.from(list as Int32Array).filter((s) => s <= samples));
    };
    const tries: [THREE.TextureDataType, number][] = [
      ...(isHalf ? ([[THREE.HalfFloatType, maxSamples(gl.RGBA16F)], [THREE.HalfFloatType, 0]] as [THREE.TextureDataType, number][]) : []),
      ...(allowByte || !isHalf ? ([[THREE.UnsignedByteType, maxSamples(gl.RGBA8)], [THREE.UnsignedByteType, 0]] as [THREE.TextureDataType, number][]) : []),
    ];
    for (const [type, smp] of tries) {
      const rt = new THREE.WebGLRenderTarget(w, h, {
        type,
        format: THREE.RGBAFormat,
        samples: smp,
        depthBuffer: true,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      rt.texture.generateMipmaps = false;
      while (!gl.isContextLost() && gl.getError()) {
        /* flush */
      }
      this.gl.setRenderTarget(rt);
      const ok = gl.isContextLost() || (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && !gl.getError());
      this.gl.setRenderTarget(null);
      if (ok) {
        this.type = type;
        return rt;
      }
      rt.dispose();
    }
    throw new Error('Could not allocate render target');
  }

  resize(width: number, height: number, quality: number, force = false): void {
    if (width < 1 || height < 1) return;
    const key = [width, height, quality, devicePixelRatio].join();
    if (key === this.made && !force) return;

    this.scale = Math.min(devicePixelRatio || 1, [2, 1.25, 1][quality] ?? 1);
    if (width * height * this.scale * this.scale > 3.6e6) {
      this.scale = Math.sqrt(3.6e6 / (width * height));
    }
    for (const rt of [this.rt, this.stA, this.stB, this.dofA, this.dofB, ...this.chain, ...this.ups]) rt?.dispose();
    this.stA = null;
    this.stB = null;
    this.dofA = null;
    this.dofB = null;

    const size = new THREE.Vector2();
    for (let attempt = 0; ; attempt++) {
      this.gl.setPixelRatio(this.scale);
      this.gl.setSize(width, height, false);
      this.gl.getDrawingBufferSize(size);
      this.w = size.x;
      this.h = size.y;
      try {
        this.rt = this.openMain(size.x, size.y, quality === 0 && attempt === 0 ? 4 : 0, attempt > 1);
        break;
      } catch (err) {
        if (attempt > 2) throw err;
        this.scale *= 0.65;
      }
    }

    const makeMip = (w: number, h: number) => {
      const rt = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
        type: this.type,
        format: THREE.RGBAFormat,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      rt.texture.generateMipmaps = false;
      return rt;
    };

    this.made = key;
    this.useStreak = quality === 0;
    if (this.useStreak) {
      this.stA = makeMip(size.x >> 3, size.y >> 2);
      this.stB = makeMip(size.x >> 3, size.y >> 2);
    }
    this.useDof = quality < 2;
    this.dofK = [0.64, 0.44, 0.0][quality] ?? 0;
    if (this.useDof) {
      this.dofA = makeMip(size.x >> 2, size.y >> 2);
      this.dofB = makeMip(size.x >> 2, size.y >> 2);
    }
    this.finalMat.uniforms.dofK.value = this.dofK;
    this.chain = [];
    this.ups = [];
    const maxMips = [6, 4, 3][quality] ?? 3;
    for (let level = 1; level <= maxMips; level++) {
      const w = size.x >> level;
      const h = size.y >> level;
      if (Math.min(w, h) < 4) break;
      this.chain.push(makeMip(w, h));
      this.ups.push(makeMip(w, h));
    }
    this.finalMat.uniforms.size.value.set(size.x, size.y);
  }

  private pass(mat: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.tri.material = mat;
    this.gl.setRenderTarget(target);
    this.gl.render(this.flat, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (!this.rt) return;
    this.gl.info.reset();
    this.gl.setRenderTarget(this.rt);
    this.gl.render(scene, camera);
    this.gl.shadowMap.autoUpdate = false;

    let src = this.rt.texture;
    let w = this.w;
    let h = this.h;
    this.chain.forEach((rt, idx) => {
      this.downMat.uniforms.t.value = src;
      this.downMat.uniforms.px.value.set(1 / w, 1 / h);
      this.downMat.uniforms.cut.value = idx === 0 ? 1.15 : 0;
      this.pass(this.downMat, rt);
      src = rt.texture;
      w = rt.width;
      h = rt.height;
    });

    // Horizontal blue anamorphic streak pass (High tier only)
    if (this.useStreak && this.stA && this.stB && this.chain.length) {
      this.strMat.uniforms.t.value = (this.chain[1] ?? this.chain[0]).texture;
      this.strMat.uniforms.w.value = 0.015;
      this.pass(this.strMat, this.stA);
      this.strMat.uniforms.t.value = this.stA.texture;
      this.strMat.uniforms.w.value = 0.03;
      this.pass(this.strMat, this.stB);
      this.finalMat.uniforms.st.value = this.stB.texture;
    } else {
      this.finalMat.uniforms.st.value = this.blackTex;
    }

    for (let i = this.chain.length - 2; i >= 0; i--) {
      this.upMat.uniforms.t.value = src;
      this.upMat.uniforms.b.value = this.chain[i].texture;
      this.upMat.uniforms.px.value.set(1 / w, 1 / h);
      this.upMat.uniforms.k.value = 1.05;
      this.pass(this.upMat, this.ups[i]);
      src = this.ups[i].texture;
      w = this.ups[i].width;
      h = this.ups[i].height;
    }

    // Quarter-res separable scene-color blur (Mid & High only; zero pass on Low)
    if (this.useDof && this.dofA && this.dofB) {
      const dw = this.dofA.width;
      const dh = this.dofA.height;
      this.blurMat.uniforms.t.value = this.rt.texture;
      this.blurMat.uniforms.dir.value.set(1.5 / dw, 0);
      this.pass(this.blurMat, this.dofA);
      this.blurMat.uniforms.t.value = this.dofA.texture;
      this.blurMat.uniforms.dir.value.set(0, 1.5 / dh);
      this.pass(this.blurMat, this.dofB);
      this.finalMat.uniforms.dof.value = this.dofB.texture;
    } else {
      this.finalMat.uniforms.dof.value = this.blackTex;
    }

    this.finalMat.uniforms.t.value = this.rt.texture;
    this.finalMat.uniforms.b.value = src;
    this.pass(this.finalMat, null);
    this.gl.shadowMap.autoUpdate = true;
  }

  makeEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#060504');

    const panel = (w: number, h: number, color: string, intensity: number, pos: [number, number, number], look: [number, number, number]) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide })
      );
      m.position.set(...pos);
      m.lookAt(...look);
      envScene.add(m);
    };

    // High-contrast film-set light strips + black negative fill for crisp metal & glass
    panel(2.2, 14, '#fff0d8', 9.0, [0, 9.5, -4], [0, 0, -4]);
    panel(1.6, 8, '#ffc580', 5.5, [-8, 6.5, -8], [0, 2, -6]);
    panel(1.4, 9, '#7ca8ff', 4.6, [10, 5, -2], [0, 2, -6]);
    panel(9, 2.2, '#ff8e4a', 5.2, [-2, 6, -16], [0, 2, 0]);
    panel(18, 18, '#1a110a', 0.45, [0, -5, -4], [0, 0, -4]);

    const tex = pmrem.fromScene(envScene, 0.025).texture;
    pmrem.dispose();
    return tex;
  }
}
