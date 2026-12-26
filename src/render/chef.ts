import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CHEF_Y, CHEF_Z, clamp, damp, ease, lerp, v3 } from '../math';
import { buildSolidSaya, type SharedBenchUniforms } from './weapons';

const TRAIL_LEN = 8;
const TRAIL_SUB = 7;

class BladeTrail {
  mesh: THREE.Mesh;
  private past: { a: THREE.Vector3; b: THREE.Vector3; k: number }[] = [];
  private p = new Float32Array(TRAIL_LEN * TRAIL_SUB * 6);
  private e = new Float32Array(TRAIL_LEN * TRAIL_SUB * 4);
  uniforms = { tint: { value: new THREE.Color(0.65, 0.72, 0.85) } };

  constructor() {
    const geo = new THREE.BufferGeometry();
    const idx: number[] = [];
    for (let i = 0; i < (TRAIL_LEN - 1) * TRAIL_SUB; i++) {
      idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('edge', new THREE.BufferAttribute(this.e, 2).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec2 edge;
          varying vec2 ve;
          void main() {
            ve = edge;
            gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 tint;
          varying vec2 ve;
          void main() {
            float e = clamp(ve.x, 0.0, 1.0);
            float s = 0.72 + 0.28 * sin(e * 61.0) * sin(e * 23.0 + 1.0);
            gl_FragColor = vec4((tint * e * e * (0.08 + 0.48 * e * e) * s + vec3(1.4, 1.25, 1.1) * pow(e, 14.0)) * max(0.0, ve.y), 1.0);
          }`,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  clear(): void {
    this.past.length = 0;
    this.mesh.visible = false;
  }

  add(a: THREE.Vector3, b: THREE.Vector3, k: number): void {
    const r = this.past;
    r.unshift({ a, b, k });
    if (r.length > TRAIL_LEN) r.pop();
    if (!r.some((x) => x.k > 0)) {
      this.mesh.visible = false;
      return;
    }
    const sample = (key: 'a' | 'b', idx: number, t: number): [number, number, number] => {
      const get = (i: number) => r[clamp(i, 0, r.length - 1)][key];
      const [p0, p1, p2, p3] = [get(idx - 1), get(idx), get(idx + 1), get(idx + 2)];
      const cr = (c: 'x' | 'y' | 'z') =>
        p1[c] +
        0.5 * t * (p2[c] - p0[c] + t * (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c] + t * (3 * (p1[c] - p2[c]) + p3[c] - p0[c])));
      return [cr('x'), cr('y'), cr('z')];
    };
    let n = 0;
    let peak = 0;
    for (let i = 0; i < r.length - 1; i++) {
      for (let s = 0; s < TRAIL_SUB; s++) {
        const t = s / TRAIL_SUB;
        const frac = (i + t) / (TRAIL_LEN - 1);
        const kk = lerp(r[i].k, r[i + 1].k, t) * (1 - frac) ** 1.6;
        peak = Math.max(peak, kk);
        this.p.set([...sample('a', i, t), ...sample('b', i, t)], n * 6);
        this.e.set([0, kk, 1, kk], n * 4);
        n++;
      }
    }
    this.mesh.visible = peak > 0.01;
    if (!this.mesh.visible) return;
    const geo = this.mesh.geometry;
    geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.edge.needsUpdate = true;
  }
}

interface ArmPose {
  hand: THREE.Vector3;
  tip: THREE.Vector3;
  edge: THREE.Vector3;
}

interface SwingState {
  on: boolean;
  t: number;
  len: number;
  hurry: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  tip0: THREE.Vector3;
  tip1: THREE.Vector3;
  edge: THREE.Vector3;
  edge0: THREE.Vector3 | null;
}

interface BoneBind {
  bone: THREE.Bone;
  child: THREE.Bone | null;
  restQuat: THREE.Quaternion;
  restWorldDir: THREE.Vector3;
}

function basisFrom(tip: THREE.Vector3, edge: THREE.Vector3): THREE.Matrix4 {
  const x = tip.clone().normalize();
  const y = edge.clone().addScaledVector(x, -edge.dot(x)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Matrix4().makeBasis(x, y, z);
}

const CHEF_SCALE = 9.2;
// Relative weapon lengths in game units (scaled from normalized Sketchfab GLBs)
const WEAPON_SCALES = [11.5, 8.6, 10.6];

/**
 * Real Blender-rigged Chef (public/chef_girl_rigged.glb) wielding 3 Sketchfab
 * PBR weapons (yanagiba, katana + hip saya, dual meat cleavers), driven live at
 * 60 fps via analytic 2-bone IK directly on the glTF skeleton bones!
 */
export class ChefRig {
  root = new THREE.Group();
  trails = new THREE.Group();
  private trail = { L: new BladeTrail(), R: new BladeTrail() };

  private model: THREE.Group | null = null;
  private capMesh: THREE.Mesh | null = null;
  private bodyMats: THREE.MeshStandardMaterial[] = [];
  private bones: Record<string, THREE.Bone> = {};
  private binds: Record<string, BoneBind> = {};

  private headAcc = new THREE.Group();
  private kasa: THREE.Group | null = null;
  private hachimaki: THREE.Group | null = null;
  private saya: THREE.Mesh | null = null;

  private sockets = { L: new THREE.Group(), R: new THREE.Group() };
  private weaponNodes: THREE.Object3D[][] = [[], [], []];
  private bumps: THREE.Mesh[] = [];
  private aura: THREE.Mesh;
  private auraU = { time: { value: 0 }, k: { value: 0 } };

  private arm: Record<'L' | 'R', ArmPose>;
  private want: Record<'L' | 'R', ArmPose>;
  private swing: Record<'L' | 'R', SwingState>;
  private wind = { L: 0, R: 0 };
  private lean = v3();
  private leanTo = v3();
  private look = v3(0, 1, 0);
  private face = { shock: 0, grin: 0, faint: 0 };
  private faceTo = { shock: 0, grin: 0, faint: 0 };
  private at = 0;
  private go = 0;
  private haste = 9;
  private t = 0;
  private storm = 0;
  private fall = -1;
  private hit = -1;
  private bumpTo = 0;
  private two = false;
  private who = 0;
  sheathed = 1;
  private wide = 1;
  private shake = 0;
  private blaze = 0;
  private point = v3(4.5, 0, 0);
  private heel = v3(0.4, 0, 0);

  private tmpQ = new THREE.Quaternion();
  private tmpPQ = new THREE.Quaternion();
  private tmpDir = v3();
  private tmpMat = new THREE.Matrix4();
  private tmpV1 = v3();
  private tmpV2 = v3();
  private upperLen = 2.1;
  private lowerLen = 2.1;

  constructor(private shared: SharedBenchUniforms) {
    this.root.position.set(0, CHEF_Y, CHEF_Z);

    // Menacing Zone 5 red storm aura behind the chef
    const ag = new THREE.InstancedBufferGeometry();
    const aq = new THREE.PlaneGeometry(1, 1);
    ag.index = aq.index;
    ag.setAttribute('position', aq.attributes.position);
    ag.setAttribute('uv', aq.attributes.uv);
    const aData = new Float32Array(13 * 4);
    for (let i = 0; i < 13; i++) {
      aData.set([Math.sin(i * 2.4) * 2.5, 7.2 + ((i * 1.7) % 5.2), i / 13, 3.4 + (i % 3) * 0.8], i * 4);
    }
    ag.setAttribute('at', new THREE.InstancedBufferAttribute(aData, 4));
    ag.instanceCount = 13;
    this.aura = new THREE.Mesh(
      ag,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: this.auraU,
        vertexShader: /* glsl */ `
          attribute vec4 at;
          uniform float time;
          varying vec2 vu;
          varying float vk, vs;
          void main() {
            float t = fract(time * 0.62 + at.z);
            vs = at.z;
            vu = uv - 0.5;
            vk = smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.45, 1.0, t));
            vec4 c = modelViewMatrix * vec4(at.x + sin(time * 2.1 + at.z * 30.0) * 0.3, at.y + t * 6.2, -1.2, 1.0);
            c.xy += position.xy * at.w * vec2(0.8, 1.35) * (0.7 + t * 0.7);
            gl_Position = projectionMatrix * c;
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
            vec2 p = vu * vec2(3.6, 1.7) + vs * 31.0 + vec2(0.0, -time * 1.5);
            float d = n(p) * 0.6 + n(p * 2.4 + 4.0) * 0.4;
            gl_FragColor = vec4(vec3(1.0, 0.13, 0.05) * (1.0 - smoothstep(0.06, 0.5, r)) * smoothstep(0.38, 0.9, d) * vk * k, 1.0);
          }`,
      })
    );
    this.aura.frustumCulled = false;
    this.aura.renderOrder = 3;
    this.aura.visible = false;
    this.root.add(this.aura);

    // Comic bonk bumps (mounted to Head bone once GLB loads)
    const bumpMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.2 });
    const bg = new THREE.SphereGeometry(1, 20, 16);
    const bp = bg.attributes.position;
    const cols = new Float32Array(bp.count * 3);
    const c1 = new THREE.Color('#c87654');
    const c2 = new THREE.Color('#d1422e');
    for (let i = 0; i < bp.count; i++) {
      c1.clone().lerp(c2, clamp(bp.getZ(i) * 0.6 + bp.getY(i) * 0.35 + 0.35)).toArray(cols, i * 3);
    }
    bg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(bg, bumpMat);
      m.visible = false;
      this.headAcc.add(m);
      this.bumps.push(m);
    }

    // Cool Sketchfab headgear containers (populated inside load())
    this.kasa = new THREE.Group();
    this.headAcc.add(this.kasa);

    this.hachimaki = new THREE.Group();
    this.headAcc.add(this.hachimaki);

    this.trails.add(this.trail.L.mesh, this.trail.R.mesh);
    this.root.add(this.sockets.L, this.sockets.R);

    const makeArm = (s: number): ArmPose => ({
      hand: v3(s * 2.0, 9.75, 2.2),
      tip: v3(-s * 0.30, 0.12, 0.94).normalize(),
      edge: v3(0, -1, 0.25).normalize(),
    });
    this.arm = { L: makeArm(1), R: makeArm(-1) };
    this.want = { L: makeArm(1), R: makeArm(-1) };
    const makeSwing = (): SwingState => ({
      on: false, t: 0, len: 0.2, hurry: 1,
      from: v3(), to: v3(), tip0: v3(), tip1: v3(), edge: v3(), edge0: null,
    });
    this.swing = { L: makeSwing(), R: makeSwing() };
  }

  /** Load real rigged Chef + 3 real Sketchfab weapons from /public */
  async load(): Promise<void> {
    const loader = new GLTFLoader();
    const [chefGltf, yanagibaGltf, katanaGltf, cleaverGltf, kasaGltf, kabutoGltf] = await Promise.all([
      loader.loadAsync('/chef_girl_rigged.glb'),
      loader.loadAsync('/weapon_yanagiba.glb'),
      loader.loadAsync('/weapon_katana.glb'),
      loader.loadAsync('/weapon_cleaver.glb'),
      loader.loadAsync('/hat_iaido.glb'),
      loader.loadAsync('/hat_kabuto.glb'),
    ]);

    // Mount sleek gunmetal-silver samurai kabuto helmet for Hard (Iaido)
    if (this.kasa) {
      const k = kasaGltf.scene;
      k.scale.setScalar(0.96);
      k.position.set(0, 0.048, 0.028);
      k.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = false;
          const m = (o as THREE.Mesh).material;
          if (m instanceof THREE.MeshStandardMaterial) {
            m.envMapIntensity = 1.4;
            m.metalness = 0.72;
            m.roughness = 0.28;
          }
        }
      });
      this.kasa.add(k);
    }

    // Mount ornate gold-horned samurai kabuto helmet + menpo mask for Very Hard (Triple)
    if (this.hachimaki) {
      const kb = kabutoGltf.scene;
      kb.scale.setScalar(1.02);
      kb.position.set(0, -0.048, 0.038);
      kb.rotation.y = 0; // face front toward camera (+Z in Three.js)
      kb.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = false;
          const m = (o as THREE.Mesh).material;
          if (m instanceof THREE.MeshStandardMaterial) m.envMapIntensity = 1.15;
        }
      });
      this.hachimaki.add(kb);
    }

    const model = chefGltf.scene;
    model.scale.setScalar(CHEF_SCALE);
    this.model = model;
    this.root.add(model);

    // Collect materials, cap mesh, and humanoid bones
    model.traverse((obj) => {
      if ((obj as THREE.Bone).isBone) {
        this.bones[obj.name] = obj as THREE.Bone;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = false;
        if (m.name.includes('Cap') || m.name === 'Object_0002' || m.name.includes('002')) {
          this.capMesh = m;
        }
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            if (mat.name === 'M_ChefFist') {
              // Keep natural warm skin tone — NEVER overwrite fists with outfit white/blue tint!
              mat.color.setRGB(0.56, 0.34, 0.24);
              mat.roughness = 0.62;
              mat.envMapIntensity = 0.35;
            } else {
              mat.envMapIntensity = 0.6;
              if (!this.bodyMats.includes(mat)) this.bodyMats.push(mat);
            }
          }
        }
      }
    });

    // If GLTF split renamed Chef_Cap -> Object_1 etc., detect by world bounding box height
    if (!this.capMesh) {
      model.updateMatrixWorld(true);
      const meshes: THREE.Mesh[] = [];
      model.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
      if (meshes.length > 1) {
        meshes.sort((a, b) => {
          const ba = new THREE.Box3().setFromObject(a).min.y;
          const bb = new THREE.Box3().setFromObject(b).min.y;
          return bb - ba;
        });
        this.capMesh = meshes[0];
      }
    }

    // Record exact rest pose quaternions & world bone directions in T-pose
    model.updateMatrixWorld(true);
    const captureBind = (name: string, childName?: string, fallbackDir?: THREE.Vector3) => {
      const b = this.bones[name];
      if (!b) return;
      const p0 = b.getWorldPosition(v3());
      let dir = fallbackDir ? fallbackDir.clone().normalize() : v3(0, 1, 0);
      if (childName && this.bones[childName]) {
        const p1 = this.bones[childName].getWorldPosition(v3());
        if (p1.distanceToSquared(p0) > 1e-6) dir = p1.sub(p0).normalize();
      }
      this.binds[name] = {
        bone: b,
        child: childName && this.bones[childName] ? this.bones[childName] : null,
        restQuat: b.quaternion.clone(),
        restWorldDir: dir,
      };
    };
    captureBind('Spine', 'Chest');
    captureBind('Chest', 'Neck');
    captureBind('Neck', 'Head');
    captureBind('Head', undefined, v3(0, 1, 0));
    captureBind('LeftArm', 'LeftForeArm');
    captureBind('LeftForeArm', 'LeftHand');
    captureBind('RightArm', 'RightForeArm');
    captureBind('RightForeArm', 'RightHand');

    // Measure actual arm segment lengths in root-local space for crisp 2-bone IK
    if (this.bones.RightArm && this.bones.RightForeArm && this.bones.RightHand) {
      const pS = this.root.worldToLocal(this.bones.RightArm.getWorldPosition(v3()));
      const pE = this.root.worldToLocal(this.bones.RightForeArm.getWorldPosition(v3()));
      const pW = this.root.worldToLocal(this.bones.RightHand.getWorldPosition(v3()));
      this.upperLen = pS.distanceTo(pE);
      this.lowerLen = pE.distanceTo(pW);
    }

    // Mount headgear & bonk bumps directly to Head bone!
    if (this.bones.Head) {
      this.bones.Head.add(this.headAcc);
      this.headAcc.position.set(0, 0, 0);
      // Cancel bone orientation so head accessories stay upright in head space
      const hq = new THREE.Quaternion();
      this.bones.Head.getWorldQuaternion(hq);
      this.headAcc.quaternion.copy(hq).invert();
    }

    // Mount tucked Iaido scabbard (saya) on left hip belt (Hips bone — NEVER across chest!)
    this.saya = buildSolidSaya(this.shared, 0.145);
    if (this.bones.Hips) {
      this.bones.Hips.add(this.saya);
      this.saya.position.set(0.22, -0.02, 0.04);
      this.saya.rotation.set(0.18, Math.PI * 0.68, -0.18);
    }

    // Prepare real Sketchfab PBR weapons inside L & R hand grip sockets
    const prepWeapon = (gltfScene: THREE.Group, scale: number, extraRotX = 0, gripOffsetX = 0): THREE.Group => {
      const g = new THREE.Group();
      const c = gltfScene.clone(true);
      c.scale.setScalar(scale);
      if (extraRotX) c.rotation.x = extraRotX;
      if (gripOffsetX) c.position.x = gripOffsetX;
      c.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          m.castShadow = false;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if (mat instanceof THREE.MeshStandardMaterial) mat.envMapIntensity = 1.25;
          }
        }
      });
      g.add(c);
      return g;
    };

    for (const side of ['L', 'R'] as const) {
      const sock = this.sockets[side];

      const y = prepWeapon(yanagibaGltf.scene, WEAPON_SCALES[0], Math.PI * 0.5, 0.23);
      sock.add(y);
      this.weaponNodes[0].push(y);

      if (side === 'R') {
        const k = prepWeapon(katanaGltf.scene, WEAPON_SCALES[1], Math.PI * 0.5, 0.17);
        sock.add(k);
        this.weaponNodes[1].push(k);
      }

      const cl = prepWeapon(cleaverGltf.scene, WEAPON_SCALES[2], Math.PI * 0.5, 0.62);
      sock.add(cl);
      this.weaponNodes[2].push(cl);
    }

    this.dress(this.who);
    this.reset();
  }

  dress(idx: number): void {
    this.who = idx;
    if (this.capMesh) this.capMesh.visible = idx === 0;
    if (this.kasa) this.kasa.visible = idx === 1;
    if (this.hachimaki) this.hachimaki.visible = idx === 2;
    if (this.saya) this.saya.visible = idx === 1;

    this.weaponNodes.forEach((arr, i) => arr.forEach((o) => (o.visible = i === idx)));

    // Subtle outfit tint so each level's chef reads with a distinct dramatic identity
    const tints = ['#ffffff', '#8ab0ec', '#e0bfa0'];
    for (const mat of this.bodyMats) {
      mat.color.set(tints[idx] ?? '#ffffff');
    }

    // Blade trail spans (matching exported Sketchfab GLB blade lengths!)
    this.point.set(idx === 1 ? 6.9 : idx === 2 ? 3.0 : 4.3, 0, 0);
    this.heel.set(idx === 1 ? 0.55 : idx === 2 ? 0.35 : 0.45, 0, 0);
  }

  reset(): void {
    this.at = this.go = 0;
    this.haste = 9;
    this.auraU.k.value = 0;
    this.aura.visible = false;
    this.trail.L.clear();
    this.trail.R.clear();
    this.t = 0;
    this.fall = this.hit = -1;
    this.storm = 0;
    this.two = false;
    this.bumpTo = 0;
    this.bumps.forEach((b) => { b.visible = false; b.scale.setScalar(0.001); });
    this.wind = { L: 0, R: 0 };
    this.sheathed = 1;
    this.shake = 0;
    Object.assign(this.faceTo, { shock: 0, grin: 0, faint: 0 });
    Object.assign(this.face, this.faceTo);
    this.swing.L.on = this.swing.R.on = false;
    this.leanTo.set(0, 0, 0);
    this.lean.set(0, 0, 0);
    this.root.position.set(0, CHEF_Y, CHEF_Z);
    this.root.rotation.set(0, 0, 0);
    this.dress(this.who);
    this.idle();
    for (const side of ['L', 'R'] as const) {
      this.arm[side].hand.copy(this.want[side].hand);
      this.arm[side].tip.copy(this.want[side].tip);
      this.arm[side].edge.copy(this.want[side].edge);
    }
    this.pose(0);
  }

  watch(pos: THREE.Vector3): void {
    this.look.copy(pos);
    this.wide = clamp((pos.z - CHEF_Z - 6.4) / 3.2);
  }

  mood(m: Partial<typeof this.faceTo>): void { Object.assign(this.faceTo, m); }
  draw(): void { this.two = true; this.mood({ grin: 0.7 }); }
  flood(k: number): void { this.storm = k; if (!k) { this.go = 0; this.haste = 9; } }
  ready(hand: number, wait: number, span = 0.34): void {
    this.wind[hand ? 'L' : 'R'] = wait < span ? clamp(1 - wait / span) : 0;
  }

  chop(hand: number, atX: number, deg = 90): void {
    const side = hand ? 'L' : 'R';
    const s = hand ? 1 : -1;
    const sw = this.swing[side];
    this.go = atX - s * 1.36;
    this.haste = 44;
    sw.on = true; sw.t = 0; sw.edge0 = null; sw.len = 0.085; sw.hurry = 0.5;
    sw.from.set(s * 0.9, 15.2, 2.8);
    sw.to.set(s * 0.9, 9.5, 4.1);
    sw.tip0.set(0, 0.95, -0.2).normalize();
    sw.tip1.set(0, -0.2, 1).normalize();
    sw.edge.set(0, -1, 0.2).normalize();
    this.leanTo.set(0.2, -s * 0.16, 0);
    const rad = (deg * Math.PI) / 180;
    const cot = Math.cos(rad) / Math.sin(rad);
    if (Math.abs(cot) > 0.01) {
      sw.from.x += cot * 5;
      sw.tip0.x = cot * 0.95; sw.tip0.normalize();
      sw.edge.x = -cot; sw.edge.normalize();
      this.leanTo.z = -cot * 0.2;
      this.go += s * 0.729 * Math.abs(cot) - 0.279 * cot;
    }
  }

  slash(hand: number, deg: number, hurry = 1): void {
    const side = hand ? 'L' : 'R';
    const s = hand ? 1 : -1;
    const rad = (deg * Math.PI) / 180;
    const cs = Math.cos(rad);
    const sn = Math.sin(rad);
    const sw = this.swing[side];
    const dir = v3(cs * sn > 0 || Math.abs(cs) < 0.02 ? Math.abs(cs) : -Math.abs(cs), sn, 0);
    if (Math.abs(cs) < 0.02) dir.x = s * 0.1;
    const mid = v3(s * 1.1, 11.4, 3.6);

    sw.on = true; sw.t = 0; sw.edge0 = null; sw.len = 0.17 / hurry; sw.hurry = hurry;
    sw.from.copy(this.arm[side].hand).lerp(mid.clone().addScaledVector(dir, 3.2), 0.75);
    sw.to.copy(mid).addScaledVector(dir, -2.8).add(v3(0, 0, 0.8));
    sw.to.y = Math.max(9.2, sw.to.y);
    sw.tip0.copy(dir).multiplyScalar(0.95).add(v3(0, 0.2, 0.25)).normalize();
    sw.tip1.copy(dir).multiplyScalar(-0.55).add(v3(0, 0, 1)).normalize();
    sw.edge.copy(dir).multiplyScalar(-1).add(v3(0, 0, 0.5)).normalize();
    this.leanTo.set(0.1, -s * 0.22, s * 0.05);
    if (this.who === 1) {
      sw.from.copy(this.arm.R.hand); sw.tip0.copy(this.arm.R.tip);
      sw.len = 0.11; sw.hurry = 1.4;
      this.leanTo.set(0.16, 0.34, 0.04);
    } else if (this.who === 2) {
      this.shake = (hand ? 1 : -1) * 0.45;
    }
    if (this.storm) {
      this.leanTo.set(0.22 + Math.abs(dir.y) * 0.05, -s * 0.46, s * 0.12);
      this.go = clamp(-s * 0.42 + (Math.random() - 0.5) * 0.3, -0.6, 0.6);
      this.haste = 16;
    }
  }

  cross(hard: boolean, calm = false): void {
    this.go = 0; this.haste = 9;
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      const sw = this.swing[side];
      sw.on = true; sw.t = 0; sw.len = 0.17; sw.hurry = 0.55;
      sw.from.set(s * 2.4, 15.0, 3.0);
      sw.to.set(-s * 1.5, (hard ? 9.4 : 10.0) + (s > 0 ? 0.5 : 0), 4.2);
      sw.tip0.set(s * 0.62, 0.78, 0.12).normalize();
      sw.tip1.set(-s * 0.86, -0.16, 0.62).normalize();
      sw.edge0 = null; sw.edge.set(-s * 0.55, -0.75, 0.5).normalize();
    }
    this.leanTo.set(hard ? 0.34 : 0.24, 0, 0);
    this.blaze = calm ? 0 : hard ? 1.3 : 1;
  }

  bonk(power: number): void {
    this.hit = 0; this.bumpTo = power;
    Object.assign(this.faceTo, { shock: 0, grin: 0, faint: 1 });
    this.swing.L.on = this.swing.R.on = false;
  }

  collapse(): void { if (this.fall < 0) this.fall = 0; }
  brow(out = v3()): THREE.Vector3 {
    if (this.bones.Head) return this.bones.Head.localToWorld(out.set(0, 0.11, 0.11));
    return this.root.localToWorld(out.set(0, 14.8, 1.0));
  }
  crown(out = v3()): THREE.Vector3 {
    if (this.bones.Head) return this.bones.Head.localToWorld(out.set(0, this.who === 0 ? 0.26 : 0.23, 0));
    return this.root.localToWorld(out.set(0, 16.4, 0));
  }

  private idle(): void {
    const t = this.t;
    const breath = Math.sin(t * 1.6) * 0.14;
    const sway = Math.sin(t * 1.05) * 0.12;
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      const w = this.want[side];
      const wind = this.wind[side];
      const restingL = side === 'L' && !this.two && this.who === 0;

      // Natural grounded chef stance (relaxed elbows by waist, inspired by reference framing!)
      if (this.who === 0) {
        // Head Chef: right fist holds yanagiba forward over the board; left hand rests low by counter
        if (restingL) {
          w.hand.set(2.12, 9.48 + breath * 0.5, 1.75 + sway * 0.35);
          w.tip.set(-0.20, -0.25, 0.95).normalize();
          w.edge.set(0, -1, -0.2).normalize();
        } else if (side === 'R') {
          w.hand.set(-1.95, 9.72 + breath * 0.8, 2.25 + sway * 0.45);
          w.tip.set(0.30, 0.10, 0.95).normalize();
          w.edge.set(0, -1, 0.25).normalize();
        } else {
          // Zone 2 twin-blade guard
          w.hand.set(1.98, 9.78 + breath * 0.8, 2.25 - sway * 0.45);
          w.tip.set(-0.32, 0.12, 0.94).normalize();
          w.edge.set(0, -1, 0.25).normalize();
        }
      } else if (this.who === 1) {
        // Iaido Master: left fist grips hip scabbard; right fist holds katana low & menacing
        if (side === 'L') {
          w.hand.set(2.05, 9.45 + breath * 0.4, 1.25);
          w.tip.set(-0.6, 0.25, 0.75).normalize();
          w.edge.set(0, -1, 0.2).normalize();
        } else {
          const sh = this.sheathed * 0.22;
          w.hand.set(lerp(-1.90, -1.68, sh), lerp(9.95 + breath * 0.6, 9.65, sh), lerp(2.30, 2.15, sh));
          w.tip.set(0.62, lerp(0.30, 0.20, sh), lerp(0.72, 0.78, sh)).normalize();
          w.edge.set(0, -1, 0.24).normalize();
        }
      } else {
        // Triple Blade: fists pushed forward, cleavers angled forward & upward so handle butts stay clear of elbows/forearms!
        w.hand.set(s * 1.92, 10.15 + breath * 0.8, 2.68 + s * sway * 0.4);
        w.tip.set(-s * 0.06, 0.58, 0.81).normalize();
        w.edge.set(0, -1, 0.35).normalize();
      }

      if (this.storm) {
        const b = Math.sin(t * 7) * 0.2;
        w.hand.set(s * 1.55, 11.6 + b, lerp(2.6, 3.25, this.wide));
        w.tip.set(-s * lerp(0.5, 0.2, this.wide), 0.45 + b * 0.2, lerp(0.55, 0.85, this.wide)).normalize();
        w.edge.set(-s * 0.4, -0.85, 0.3).normalize();
      }
      if (wind > 0) {
        const k = ease.both(wind);
        w.hand.lerp(this.storm ? v3(s * 1.05, 14.8 + Math.sin(t * 40) * 0.05, 2.1) : v3(s * 1.8, 14.1, 2.4), k);
        w.tip.lerp(v3(-s * 0.25, 0.9, -0.4), k).normalize();
        w.edge.lerp(v3(0, 0.2, 1), k).normalize();
      }
    }
  }

  private tmpPQInv = new THREE.Quaternion();
  private tmpV3 = v3();
  private tmpV4 = v3();
  private tmpV5 = v3();
  private tmpV6 = v3();
  private tmpE = new THREE.Euler();

  private updateBoneChain(bone: THREE.Object3D | null | undefined): void {
    if (!bone) return;
    bone.updateMatrix();
    if (bone.parent) bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
    else bone.matrixWorld.copy(bone.matrix);
  }

  private aimBoneWorld(name: string, targetDirWorld: THREE.Vector3): void {
    const bind = this.binds[name];
    if (!bind) return;
    const { bone, child, restQuat, restWorldDir } = bind;
    bone.quaternion.copy(restQuat);
    const parent = bone.parent;
    if (!parent) return;
    bone.updateMatrix();
    bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
    // Measure LIVE current world direction using just 2 matrix updates (NO recursive subtree walk!)
    let curDir = restWorldDir;
    if (child) {
      child.updateMatrix();
      child.matrixWorld.multiplyMatrices(bone.matrixWorld, child.matrix);
      this.tmpV1.setFromMatrixPosition(bone.matrixWorld);
      this.tmpV2.setFromMatrixPosition(child.matrixWorld);
      if (this.tmpV2.distanceToSquared(this.tmpV1) > 1e-6) {
        curDir = this.tmpDir.copy(this.tmpV2).sub(this.tmpV1).normalize();
      }
    }
    parent.getWorldQuaternion(this.tmpPQ);
    this.tmpPQInv.copy(this.tmpPQ).invert();
    this.tmpV3.copy(targetDirWorld).normalize();
    this.tmpQ.setFromUnitVectors(curDir, this.tmpV3);
    // qTarget = P^-1 * qDelta * P (zero allocations!)
    this.tmpPQInv.multiply(this.tmpQ).multiply(this.tmpPQ);
    bone.quaternion.premultiply(this.tmpPQInv);
    bone.updateMatrix();
    bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
    if (child) {
      child.matrixWorld.multiplyMatrices(bone.matrixWorld, child.matrix);
    }
  }

  private solveArmIK(side: 'L' | 'R', wristRoot: THREE.Vector3): void {
    const s = side === 'L' ? 1 : -1;
    const upperName = side === 'L' ? 'LeftArm' : 'RightArm';
    const lowerName = side === 'L' ? 'LeftForeArm' : 'RightForeArm';
    const uBind = this.binds[upperName];
    const lBind = this.binds[lowerName];
    if (!uBind || !lBind) return;

    // Walk only parent chain from uBind up to root instead of full subtree update
    const chain: THREE.Object3D[] = [];
    let p: THREE.Object3D | null = uBind.bone.parent;
    while (p && p !== this.root) {
      chain.push(p);
      p = p.parent;
    }
    for (let i = chain.length - 1; i >= 0; i--) this.updateBoneChain(chain[i]);
    this.updateBoneChain(uBind.bone);

    this.tmpV1.setFromMatrixPosition(uBind.bone.matrixWorld);
    const shoulder = this.root.worldToLocal(this.tmpV1);

    const toW = this.tmpV2.copy(wristRoot).sub(shoulder);
    const rawD = toW.length();
    const L1 = this.upperLen;
    const L2 = this.lowerLen;
    const d = clamp(rawD, Math.abs(L1 - L2) + 0.08, L1 + L2 - 0.05);
    if (rawD > 1e-4) toW.divideScalar(rawD);
    else toW.set(0, -1, 0);
    const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, L1 * L1 - x * x));
    this.tmpV4.set(s * 0.65, -0.72, -0.25);
    this.tmpV4.addScaledVector(toW, -this.tmpV4.dot(toW));
    if (this.tmpV4.lengthSq() < 1e-5) this.tmpV4.set(s, -1, 0);
    this.tmpV4.normalize();

    this.tmpV5.copy(shoulder).addScaledVector(toW, x).addScaledVector(this.tmpV4, h);
    this.tmpV6.copy(this.tmpV5).sub(shoulder).applyQuaternion(this.root.quaternion).normalize();
    this.aimBoneWorld(upperName, this.tmpV6);

    this.tmpV6.copy(wristRoot).sub(this.tmpV5).applyQuaternion(this.root.quaternion).normalize();
    this.aimBoneWorld(lowerName, this.tmpV6);
  }

  step(dt: number): void {
    this.t += dt;
    this.idle();
    for (const side of ['L', 'R'] as const) {
      const cur = this.arm[side];
      const dst = this.want[side];
      const sw = this.swing[side];
      if (sw.on) {
        sw.t += dt;
        const p = clamp(sw.t / sw.len);
        const k = sw.edge0 ? ease.both(p) * 0.5 + ease.out(p) * 0.5 : ease.out(p);
        cur.hand.copy(sw.from).lerp(sw.to, k);
        cur.hand.z += Math.sin(k * Math.PI) * 1.2 * (this.storm ? lerp(0.2, 1, this.wide) : 1);
        cur.tip.copy(sw.tip0).lerp(sw.tip1, k).normalize();
        cur.edge.copy(sw.edge);
        if (sw.t > sw.len + 0.1 / sw.hurry) sw.on = false;
      } else {
        const spd = this.who === 1 ? 24 : this.storm ? 26 : this.wind[side] ? 20 : 7.5;
        cur.hand.lerp(dst.hand, 1 - Math.exp(-spd * dt));
        cur.tip.lerp(dst.tip, 1 - Math.exp(-spd * dt)).normalize();
        cur.edge.lerp(dst.edge, 1 - Math.exp(-spd * dt)).normalize();
      }
    }
    if (this.storm && !this.swing.L.on && !this.swing.R.on) {
      const k = Math.min(this.wind.L, this.wind.R);
      this.leanTo.set(lerp(0.26, -0.16, k), 0, Math.sin(this.t * 7) * 0.02);
      this.go *= 0.9;
    } else if (!this.swing.L.on && !this.swing.R.on) {
      this.leanTo.set(0.03 + (this.two ? 0.05 : 0), (this.wind.L - this.wind.R) * 0.22, 0);
    }

    this.lean.lerp(this.leanTo, 1 - Math.exp(-(this.storm ? 26 : 12) * dt));
    this.at += (this.go - this.at) * (1 - Math.exp(-this.haste * dt));
    this.auraU.time.value = this.t;
    this.auraU.k.value = damp(this.auraU.k.value, this.storm * lerp(0.2, 0.42, this.wide), 4, dt);
    this.aura.visible = this.auraU.k.value > 0.01;

    for (const k of ['shock', 'grin', 'faint'] as const) {
      this.face[k] = damp(this.face[k], this.faceTo[k], k === 'shock' ? 22 : 9, dt);
    }
    if (this.hit >= 0) this.hit += dt;
    if (this.fall >= 0) this.fall += dt;
    this.pose(dt);

    if (dt > 0) {
      for (const side of ['L', 'R'] as const) {
        const sock = this.sockets[side];
        sock.updateWorldMatrix(true, false);
        const rgb = this.storm ? [1.9, 0.34, 0.2] : this.blaze ? [1.9, 2.1, 2.4] : this.who === 1 ? [0.45, 0.75, 1.4] : [1.0, 0.72, 0.48];
        this.trail[side].uniforms.tint.value.setRGB(rgb[0], rgb[1], rgb[2]);
        this.trail[side].add(
          sock.localToWorld(this.heel.clone()),
          sock.localToWorld(this.point.clone()),
          this.swing[side].on && this.fall < 0 ? (this.storm ? 1 : this.blaze || 0.75) : 0
        );
      }
    }
    if (!this.swing.L.on && !this.swing.R.on) this.blaze = 0;
  }

  private pose(dt: number): void {
    const breath = Math.sin(this.t * 1.5);
    const r = this.lean;
    const fallK = this.fall >= 0 ? clamp(this.fall / 0.5) ** 2 + Math.max(0, Math.sin(clamp((this.fall - 0.5) / 0.22) * Math.PI)) * -0.035 : 0;
    const hitShake = this.hit >= 0 ? Math.exp(-this.hit * 5) * Math.cos(this.hit * 14) * 0.16 : 0;
    const hitBack = this.hit >= 0 ? ease.out(this.hit / 0.25) * 0.34 * (1 - fallK) : 0;
    const daze = this.hit >= 0 ? ease.both(this.hit / 0.5) : 0;

    this.root.rotation.set(fallK * 0.12, 0, 0);
    this.root.position.set(this.at, CHEF_Y - fallK * 5.55 - this.storm * 0.35, CHEF_Z - fallK * 0.25);
    this.root.updateMatrix();
    this.root.matrixWorld.copy(this.root.matrix);

    if (!this.model) return;
    // Update only the exact ancestor chain above Chest (Armature/Hips/Spine) — never walks 60k+ child mesh trees!
    const chestBind = this.binds.Chest;
    if (chestBind) {
      const chain: THREE.Object3D[] = [];
      let p: THREE.Object3D | null = chestBind.bone.parent;
      while (p && p !== this.root) {
        chain.push(p);
        p = p.parent;
      }
      for (let i = chain.length - 1; i >= 0; i--) this.updateBoneChain(chain[i]);
      chestBind.bone.quaternion.copy(chestBind.restQuat);
      this.tmpE.set(r.x + breath * 0.015 - hitBack * 0.45, r.y, r.z);
      this.tmpQ.setFromEuler(this.tmpE);
      chestBind.bone.quaternion.multiply(this.tmpQ);
      this.updateBoneChain(chestBind.bone);
    }

    // 2. Head tracks the moving tofu!
    const headBind = this.binds.Head;
    if (headBind) {
      this.updateBoneChain(this.binds.Neck?.bone);
      this.tmpDir.copy(this.look).sub(this.root.position);
      this.tmpDir.y -= 14.5;
      const yaw = clamp(Math.atan2(this.tmpDir.x, this.tmpDir.z), -0.55, 0.55) * (1 - daze);
      const pitch = clamp(Math.atan2(-this.tmpDir.y, Math.hypot(this.tmpDir.x, this.tmpDir.z)), -0.25, 0.42) * (1 - daze);
      this.shake *= Math.exp(-dt * 7);
      headBind.bone.quaternion.copy(headBind.restQuat);
      this.tmpE.set(pitch * 0.55 - hitBack * 0.5 + hitShake * 1.1, yaw * 0.65 - r.y * 0.35 + this.shake, daze * 0.1);
      this.tmpQ.setFromEuler(this.tmpE);
      headBind.bone.quaternion.multiply(this.tmpQ);
      this.updateBoneChain(headBind.bone);
    }

    // 3. Drive real Blender arms via 2-bone IK directly onto the Left/RightHand bones!
    for (const side of ['L', 'R'] as const) {
      const armPose = this.arm[side];
      this.solveArmIK(side, armPose.hand);

      // Anchor weapon socket straight through the closed-fist finger tunnel (0.068m down Hand bone!)
      const hBone = this.bones[side === 'L' ? 'LeftHand' : 'RightHand'];
      const sock = this.sockets[side];
      if (hBone) {
        this.updateBoneChain(hBone);
        this.tmpV1.set(0, 0.068, 0).applyMatrix4(hBone.matrixWorld);
        sock.position.copy(this.root.worldToLocal(this.tmpV1));
      } else {
        sock.position.copy(armPose.hand);
      }
      sock.quaternion.setFromRotationMatrix(basisFrom(armPose.tip, armPose.edge));

      // Hide unused weapons cleanly (Head Chef holds 1 yanagiba until Zone 2, Iaido holds katana in R hand!)
      const hideL = side === 'L' && !this.two && this.who === 0 && !this.swing.L.on;
      sock.visible = !(side === 'L' && this.who === 1) && !hideL;
    }

    const bt = this.bumpTo;
    this.bumps.forEach((b, i) => {
      const k = bt > 0 && this.hit > 0.18 + i * 0.22 && (i === 0 || bt >= 0.9999) ? ease.back((this.hit - 0.18 - i * 0.22) / 0.32) * (i ? [0, 0.72, 0.5][i] : 1) : 0;
      const sc = (0.025 + bt * 0.035) * k;
      b.visible = k > 0.01;
      if (b.visible) {
        b.scale.set(sc * 0.95, sc * (i ? 0.9 : 1.05), sc * 0.95);
        b.position.set(0.01, 0.17 + i * 0.025, 0.105);
      }
    });
  }
}
