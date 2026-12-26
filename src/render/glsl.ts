/**
 * Shared GLSL PBR library distilled from ChetasLua/three-swords/src/glsl.js:
 * - Virtual film-set reflection environment `setl()` (vertical softboxes + black flags)
 * - Analytical tube area light (overhead linear LED fixture)
 * - GGX + Smith visibility + `gaa()` geometric specular AA
 * - Screen-derivative `bump()` mapping
 * - Crevice AO, Fresnel, and warm/cool multi-light shading
 */
export const BENCH_COMMON = /* glsl */ `
precision highp float;
precision highp int;

uniform float uTime;
uniform float uWet;
uniform float uFilmSet;   // 1.0 = high-contrast film set softboxes & black flags, 0.0 = flat studio
uniform float uTubeOn;    // 1.0 = analytical linear LED overhead tube highlight
uniform vec3 uCam;
uniform vec3 uKeyDir;
uniform vec3 uKeyCol;
uniform vec3 uRimPos;
uniform vec3 uRimCol;
uniform vec3 uCoolPos;
uniform vec3 uCoolCol;
uniform vec3 uTubeA;
uniform vec3 uTubeB;
uniform vec3 uTubeCol;
uniform float uTubeR;
uniform sampler2D uNz;
uniform vec3 uFlashPos;
uniform vec3 uFlashCol;
uniform float uFlashK;

#define sat(x) clamp(x, 0.0, 1.0)
#define PI 3.14159265

float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec2 h22(vec2 p) {
  float n = h21(p);
  return vec2(n, h21(p + n + 7.1));
}
mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}
vec4 nz(vec2 p) {
  return texture(uNz, p);
}

// High-contrast virtual film set around the scene: two tall softbox strips,
// one overhead tube reflection, and pure BLACK negative-fill flags between them.
vec3 envFilmSet(vec3 R, float r) {
  vec3 e = mix(vec3(0.032, 0.024, 0.020), vec3(0.11, 0.085, 0.068), smoothstep(-0.35, 0.85, R.y));
  // Subtle cool right-side kitchen window bounce
  e += vec3(0.045, 0.075, 0.14) * pow(sat(R.x), 3.0) * smoothstep(-0.2, 0.6, R.y);
  // Subtle warm stove bounce far back
  e += vec3(0.14, 0.055, 0.02) * pow(sat(-R.z), 4.0) * smoothstep(-0.15, 0.35, R.y);

  if (uFilmSet < 0.01) {
    return mix(vec3(0.18, 0.16, 0.14), vec3(0.45, 0.41, 0.36), smoothstep(-0.5, 0.9, R.y));
  }

  float w = 0.032 + r * 0.42;
  float a = atan(R.x, R.z + 1e-4);
  // Left warm softbox strip + right cool softbox strip + overhead strip
  float s1 = smoothstep(0.18 + w, 0.18 - w, abs(a + 1.05));
  float s2 = smoothstep(0.12 + w, 0.12 - w, abs(a - 1.38));
  float s3 = smoothstep(0.09 + w, 0.09 - w, abs(a - 0.15));
  float top = smoothstep(0.68 - w, 0.68 + w, R.y) * smoothstep(0.99 + w, 0.99 - w, R.y);
  float up = smoothstep(-0.3 - w, -0.02 + w, R.y);
  // Negative-fill black flags carve dramatic shape into glass, bowls & steel
  float flags = mix(0.14, 1.0, smoothstep(0.22 - w, 0.92 + w, abs(abs(a) - 0.52) * 1.35 + R.y * R.y * 0.7));
  flags = mix(flags, 1.0, sat(r * 1.15));

  vec3 strips =
    vec3(1.15, 0.94, 0.72) * s1 * 1.45 * up +
    vec3(0.75, 0.92, 1.25) * s2 * 1.10 * up +
    vec3(1.10, 0.98, 0.85) * s3 * 0.55 * up +
    vec3(1.25, 1.08, 0.88) * top * 1.15;

  return mix(
    mix(vec3(0.18, 0.16, 0.14), vec3(0.45, 0.41, 0.36), smoothstep(-0.5, 0.9, R.y)),
    e * flags + strips * (1.0 - r * 0.38),
    uFilmSet
  );
}

float ggx(float NH, float a) {
  float a2 = a * a;
  float d = NH * NH * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d);
}
float visSmith(float NL, float NV, float a) {
  float k = a * 0.5 + 0.0001;
  return 0.25 / ((NL * (1.0 - k) + k) * (NV * (1.0 - k) + k));
}
vec2 brdfK(float r, float nv) {
  vec4 k = r * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(k.x * k.x, exp2(-9.28 * nv)) * k.x + k.y;
  return vec2(-1.04, 1.04) * a + k.zw;
}
float gaa(vec3 N, float a) {
  vec3 x = dFdx(N), y = dFdy(N);
  return sqrt(min(1.0, a * a + min(0.5 * (dot(x, x) + dot(y, y)), 0.16)));
}
vec3 bumpGrad(vec3 N, vec3 P, float h) {
  vec3 a = dFdx(P), b = dFdy(P);
  float x = dFdx(h), y = dFdy(h);
  vec3 r1 = cross(b, N), r2 = cross(N, a);
  float d = dot(a, r1);
  vec3 g = sign(d) * (x * r1 + y * r2);
  return normalize(abs(d) * N - g);
}

struct Mat {
  vec3 a;
  float m;
  float r;
  float ao;
  float f0;
  vec3 e;
};

vec3 evalLight(vec3 L, vec3 E, vec3 N, vec3 V, vec3 F0, vec3 dc, float a, float wrap) {
  vec3 H = normalize(L + V);
  float NL = dot(N, L);
  float nl = max(NL, 0.0);
  float nv = max(dot(N, V), 0.02);
  float vh = max(dot(V, H), 0.0);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - vh, 5.0);
  return E * (dc / PI * max((NL + wrap) / (1.0 + wrap), 0.0) / (1.0 + wrap) +
              F * min(ggx(max(dot(N, H), 0.0), a) * visSmith(nl, nv, a), 60.0) * nl);
}

// Analytical Representative-Point linear tube area light (overhead LED strip!)
vec3 evalTube(vec3 P, vec3 N, vec3 V, vec3 F0, vec3 dc, float a, float ao, float wrap) {
  if (uTubeOn < 0.01) return vec3(0.0);
  vec3 A = uTubeA - P;
  vec3 B = uTubeB - P;
  vec3 D = B - A;
  float dd = dot(D, D);
  float ln = sqrt(dd);
  vec3 q = A + D * sat(-dot(A, D) / dd);
  float d = max(length(q), uTubeR);
  vec3 E = uTubeCol * ln / (d * (d + ln * 0.45)) * uTubeOn;

  vec3 R = reflect(-V, N);
  float rd = dot(R, D);
  float tt = sat((dot(R, A) * rd - dot(A, D)) / max(dd - rd * rd, 1e-4));
  vec3 s = A + D * tt;
  vec3 toRay = R * dot(s, R) - s;
  s += toRay * sat(uTubeR / (length(toRay) + 1e-5));

  vec3 Ld = q / max(length(q), 1e-4);
  vec3 Ls = normalize(s);
  vec3 H = normalize(Ls + V);
  float nl = max(dot(N, Ls), 0.0);
  float nv = max(dot(N, V), 0.02);
  float a1 = sat(a + uTubeR / (2.0 * max(length(s), 0.1)));
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  return E * dc / PI * max((dot(N, Ld) + wrap) / (1.0 + wrap), 0.0) * mix(1.0, ao, 0.55) +
         E * F * min(ggx(max(dot(N, H), 0.0), max(a, 0.02)) * (max(a, 0.02) / max(a1, 0.02)) * visSmith(nl, nv, a), 55.0) * nl;
}

vec3 shadeBench(vec3 P, vec3 N, vec3 V, Mat m, float wrap, float coatStrength) {
  vec3 F0 = mix(vec3(m.f0), m.a, m.m);
  vec3 dc = m.a * (1.0 - m.m);
  float a = gaa(N, max(m.r * m.r, 0.0016));
  float nv = max(dot(N, V), 0.02);

  vec3 c = m.e;
  // Ambient warm/cool hemisphere fill
  vec3 hemi = mix(vec3(0.055, 0.042, 0.032), vec3(0.14, 0.13, 0.12), N.y * 0.5 + 0.5);
  c += dc * hemi * m.ao;

  // Main key directional light
  c += evalLight(normalize(uKeyDir), uKeyCol, N, V, F0, dc, max(a, 0.015), wrap);

  // Analytical linear overhead LED tube light (signature long highlight!)
  c += evalTube(P, N, V, F0, dc, a, m.ao, wrap);

  // Warm rim point light behind left
  {
    vec3 d = uRimPos - P;
    float d2 = dot(d, d) + 0.2;
    c += evalLight(d / sqrt(d2), uRimCol / d2, N, V, F0, dc, max(a, 0.02), wrap);
  }
  // Cool fill point light right side
  {
    vec3 d = uCoolPos - P;
    float d2 = dot(d, d) + 0.2;
    c += evalLight(d / sqrt(d2), uCoolCol / d2, N, V, F0, dc, max(a, 0.02), wrap);
  }
  // Dynamic slash flash light sweeping across the board
  if (uFlashK > 0.005) {
    vec3 d = uFlashPos - P;
    float d2 = dot(d, d) + 0.35;
    c += evalLight(d / sqrt(d2), uFlashCol * uFlashK / d2, N, V, F0, dc, max(a, 0.025), wrap);
  }

  // Film-set specular reflection (black flags + softbox strips)
  vec3 R = reflect(-V, N);
  vec2 bk = brdfK(m.r, nv);
  float so = sat(pow(nv + m.ao, exp2(-16.0 * m.r - 1.0)) - 1.0 + m.ao);
  c += envFilmSet(R, m.r) * (F0 * bk.x + bk.y) * so;

  // Optional wet/glaze clearcoat layer
  if (coatStrength > 0.01) {
    float cr = 0.045;
    vec2 ck = brdfK(cr, nv);
    float cf = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
    c += envFilmSet(R, cr) * (0.04 * ck.x + ck.y) * coatStrength * 0.9;
    c += evalTube(P, N, V, vec3(0.04), vec3(0.0), max(gaa(N, cr * cr), 0.01), 1.0, 0.0) * coatStrength * cf;
  }

  return c;
}
`;

