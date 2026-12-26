import * as THREE from 'three';
import { SoundEngine } from '../audio';
import { CAM_DIST, CHEF_Z, clamp, damp, ease, lerp, TOFU_DEPTH, TOTAL_TICKS, v3 } from '../math';
import { RunSim, type SimEvent, type Wave } from '../sim/engine';
import { FULL_SCORE, polyMaxX, polyMaxY, polyMinX, type Poly } from '../sim/poly';
import { ChefRig } from './chef';
import { bakeNoiseAtlas } from './noise';
import { PostPipeline } from './post';
import { CounterProps, loadPropPack } from './props';
import { createContactShadow, KitchenRoom } from './room';
import { SlashRenderer } from './slashes';
import { createTextures, type TexturePack } from './textures';
import { createTofuMaterial, TofuDebris, TofuJelly, TofuSlab } from './tofu';
import type { SharedBenchUniforms } from './weapons';

const CHEF_LIGHTING: [string, string, number, number][] = [
  ['#ffd9ae', '#ff9a52', 330, 120], // Itacho
  ['#e4e9ff', '#8aa6ff', 300, 260], // Iaido
  ['#ffe3b4', '#f0c25e', 330, 110], // Triple
];

const CROUCH_T = 0.55;
const BONK_T = 1.12;
const SOUP_T = 1.25;
const PORTRAIT_LIFT = 0.06;
const CHOP_SOUND_DELAY = 0.085;

export class Stage {
  still = matchMedia('(prefers-reduced-motion: reduce)');
  view: 'title' | 'run' | 'goal' | 'soup' = 'title';
  quality = 0;
  perPixel = 0.01;
  since = 0;
  cover = 0;
  band = 0;
  bandNow = 0;
  ready = false;

  private look: PostPipeline;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(50, 1, 0.3, 120);
  private tex!: TexturePack;
  private room!: KitchenRoom;
  private chef!: ChefRig;
  private cuts = new SlashRenderer();
  private debris!: TofuDebris;
  private props!: CounterProps;
  private body!: TofuSlab;
  private jelly = new TofuJelly();
  private tofu = new THREE.Group();
  private key = new THREE.DirectionalLight('#ffd9ae', 2.2);
  private rim = new THREE.PointLight('#ff9a52', 330, 0, 2);
  private cool = new THREE.PointLight('#8fb6ff', 120, 0, 2);
  private fill = new THREE.DirectionalLight('#dfe8ff', 0.48);
  private under = createContactShadow(0.62, 0.95);
  private flash: THREE.Mesh;
  private shared!: SharedBenchUniforms;
  private flashK = 0;
  private flashPos = v3();

  private soupScene: THREE.Scene | null = null;
  private soupCam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  private soupPlate: THREE.Mesh | null = null;
  private soupSteam: THREE.Mesh | null = null;
  private soupTime = { value: 0 };
  private soupKind = '';

  private drop = 0;
  private dropV = 0;
  private who = 0;
  private drawn1: { w: Wave; n: number } | null = null;
  private hushed = 0;
  private quiet = 0;
  private tells: number[] = [];
  private shownPoly: Poly | null = null;
  private stride = 0;
  private shake = 0;
  private kick = v3();
  private t = 0;
  private wasX = 0;
  private w = 1;
  private h = 1;
  private eye = v3();
  private aim = v3();
  private wantEye = v3();
  private wantAim = v3();
  private watchPt = v3();
  private lift = 0;
  private cubes = false;
  private bonked = false;
  private drawn = false;
  private drewAt = -1;
  private swept = 0;
  private nets = 0;
  private leapt = false;
  private slow = 0;
  private bumped = -9;
  private thin = 1;
  private hitAt = v3();
  private hitTurn = new THREE.Quaternion();
  private stand = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), 0.5);
  private landed = false;
  private fell = false;
  private spot = { x: 0, l: 0, r: 0, back: 0, front: 0 };

  constructor(canvas: HTMLCanvasElement, private sound: SoundEngine) {
    this.look = new PostPipeline(canvas);
    this.scene.background = new THREE.Color('#090706');
    this.scene.fog = new THREE.FogExp2('#1b120c', 0.0075);
    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { k: { value: 0 } },
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'uniform float k; void main() { gl_FragColor = vec4(vec3(1.0, 0.95, 0.88) * k, 1.0); }',
      })
    );
    this.flash.frustumCulled = false;
    this.flash.renderOrder = 20;
    this.flash.visible = false;
    this.scene.add(this.flash);
  }

  get calm(): boolean {
    return this.still.matches;
  }

  async init(onProgress: (p: number) => void): Promise<void> {
    onProgress(0.15);
    this.scene.environment = this.look.makeEnvMap(this.look.gl);
    this.scene.environmentIntensity = 1.0;
    onProgress(0.45);
    const isCoarse = matchMedia('(pointer: coarse)').matches;
    this.tex = createTextures(Math.min(this.look.maxAniso, isCoarse ? 2 : 8));
    onProgress(0.75);

    const noiseTex = bakeNoiseAtlas(this.look.gl);
    this.shared = {
      uTime: { value: 0 },
      uWet: { value: 0.85 },
      uFilmSet: { value: 1.0 },
      uTubeOn: { value: 1.0 },
      uCam: { value: new THREE.Vector3() },
      uKeyDir: { value: new THREE.Vector3(0.45, 0.82, 0.55).normalize() },
      uKeyCol: { value: new THREE.Color('#ffdfb8').multiplyScalar(1.6) },
      uRimPos: { value: new THREE.Vector3(-4.2, 11.4, CHEF_Z - 6.8) },
      uRimCol: { value: new THREE.Color('#ff9a52').multiplyScalar(150.0) },
      uCoolPos: { value: new THREE.Vector3(8.5, 9, CHEF_Z - 1) },
      uCoolCol: { value: new THREE.Color('#8fb6ff').multiplyScalar(58.0) },
      uTubeA: { value: new THREE.Vector3(0, 12.6, -3) },
      uTubeB: { value: new THREE.Vector3(0, 12.6, -39) },
      uTubeCol: { value: new THREE.Color('#fff1dc').multiplyScalar(2.9) },
      uTubeR: { value: 0.2 },
      uNz: { value: noiseTex },
      uFlashPos: { value: new THREE.Vector3(0, 1.0, 0) },
      uFlashCol: { value: new THREE.Color('#ffae62') },
      uFlashK: { value: 0 },
    };

    this.room = new KitchenRoom(this.tex, this.shared);
    this.chef = new ChefRig(this.shared);
    await this.chef.load();
    const debrisMat = createTofuMaterial(this.tex.tofu, this.tex.tofu_n);
    const bodyMat = createTofuMaterial(this.tex.tofu, this.tex.tofu_n);
    this.jelly.bind(bodyMat);
    this.body = new TofuSlab(bodyMat);
    this.tofu.add(this.body.group);
    this.debris = new TofuDebris(debrisMat, (p, big) => this.sound.thud(p, big));
    this.props = new CounterProps((big) => this.sound.clink(big), this.shared);
    const propPack = await loadPropPack();
    this.props.setPack(propPack);
    this.room.addHeroShelfProps(propPack);

    this.scene.add(
      this.room.group,
      this.chef.root,
      this.chef.trails,
      this.tofu,
      this.debris.group,
      this.props.group,
      this.cuts.group,
      this.key,
      this.key.target,
      this.rim,
      this.cool,
      this.fill,
      this.fill.target,
      this.under
    );

    const ambient = new THREE.AmbientLight('#3e3328', 0.26);
    this.scene.add(ambient);

    const sh = this.key.shadow;
    const useShadow = this.quality < 2;
    this.key.castShadow = useShadow;
    this.look.gl.shadowMap.enabled = useShadow;
    const sz = this.quality === 0 ? 1024 : 512;
    sh.mapSize.set(sz, sz);
    Object.assign(sh.camera, { left: -5, right: 5, top: 9, bottom: -9, near: 1, far: 30 });
    sh.bias = -0.0006;
    sh.normalBias = 0.03;
    sh.radius = 5;

    this.rim.position.set(-4.2, 11.4, CHEF_Z - 6.8);
    this.cool.position.set(8.5, 9, CHEF_Z - 1);
    const chefKey = new THREE.PointLight('#ffcf96', 115, 32, 2);
    chefKey.position.set(0.6, 6.2, CHEF_Z + 8.5);
    this.scene.add(chefKey);

    // Single warm stove backsplash glow lighting the hanging utensils, copper pots & chef rim
    const backWash = new THREE.PointLight('#ffa654', 190, 32, 2);
    backWash.position.set(0, 7.2, -43.5);
    this.scene.add(backWash);

    this.ready = true;
    this.reset('title');
    this.warm();
    onProgress(1);
  }

  private warm(): void {
    const dummy = new RunSim(1);
    this.debris.addPiece(dummy.poly, { x: 0, y: 0, z: -3, a: 0, n: [1, 0], d: -9, mx: 0, my: 0 }, { x: 0, y: 0, z: 0, w: 0 }, false);
    this.debris.cell(dummy.poly, 0, 0, -3);
    this.look.gl.compile(this.scene, this.cam);
    this.frame(0, dummy, 1);
    this.debris.clear();
    this.look.gl.info.reset();
    this.setupSoup();
  }

  cast(who: number): void {
    this.who = who;
    if (this.ready) this.chef.dress(who);
    const [kCol, rCol, rInt, cInt] = CHEF_LIGHTING[who];
    this.key.color.set(kCol);
    this.rim.color.set(rCol);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.set(['#1b120c', '#0d1320', '#1b140b'][who] ?? '#1b120c');
    }
    if (this.shared) {
      this.shared.uKeyCol.value.set(kCol).multiplyScalar(1.6);
      this.shared.uRimCol.value.set(rCol).multiplyScalar(rInt * 0.45);
      this.shared.uCoolCol.value.set('#8fb6ff').multiplyScalar(cInt * 0.48);
    }
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return;
    this.w = width;
    this.h = height;
    if (this.soupScene) this.setupSoup();
    this.look.resize(width, height, this.quality);
    this.updateLens();
    this.cuts.size(width, height);
  }

  setQuality(q: number, force = false): void {
    const next = clamp(Math.round(q), 0, 2);
    if (next === this.quality && !force) return;
    this.quality = next;
    this.look.resize(this.w, this.h, this.quality, force);
    const sh = this.key.shadow;
    const useShadow = this.quality < 2;
    this.key.castShadow = useShadow;
    this.look.gl.shadowMap.enabled = useShadow;
    if (useShadow) {
      const sz = this.quality === 0 ? 1024 : 512;
      if (sh.mapSize.x !== sz) {
        sh.mapSize.set(sz, sz);
        sh.map?.dispose();
        sh.map = null;
      }
      this.look.gl.shadowMap.needsUpdate = true;
    } else if (sh.map) {
      sh.map.dispose();
      sh.map = null;
    }
    this.updateLens();
    this.cuts.size(this.w, this.h);
  }

  lighter(force = false): void {
    if (this.quality < 2) this.setQuality(this.quality + 1, force);
    else if (force) this.setQuality(2, true);
  }

  private updateLens(): void {
    const aspect = this.w / this.h;
    this.cam.aspect = aspect;
    this.cam.fov =
      aspect < 0.62
        ? clamp((2 * Math.atan(2.42 / CAM_DIST / aspect) * 180) / Math.PI, 46, 66)
        : lerp(50, 47, clamp((aspect - 0.62) / 0.9));
    this.cam.updateProjectionMatrix();
    this.thin = clamp(this.h / (2 * CAM_DIST * Math.tan((this.cam.fov * Math.PI) / 360)) / 76, 0.5, 1.2);
    this.perPixel = (2 * CAM_DIST * Math.tan((this.cam.fov * Math.PI) / 360) * aspect) / this.w * (aspect < 0.8 ? 1.25 : 1.6);
  }

  reset(view: 'title' | 'run' | 'goal' | 'soup'): void {
    this.drawn1 = null;
    this.hushed = this.quiet = 0;
    this.tells.length = 0;
    this.view = view;
    this.since = 0;
    this.cover = 0;
    this.band = this.bandNow = 0;
    this.drop = this.dropV = 0;
    this.shownPoly = null;
    this.stride = 0;
    this.shake = 0;
    this.slow = 0;
    this.cubes = this.bonked = this.drawn = this.fell = this.landed = false;
    this.drewAt = -1;
    this.wasX = 0;
    this.swept = 0;
    this.nets = 0;
    this.leapt = false;
    this.flashK = 0;
    if (!this.ready) return;
    this.shared.uFlashK.value = 0;
    this.room.reset();
    this.chef.reset();
    this.cuts.clear();
    this.debris.clear();
    this.props.reset();
    this.jelly.still();
    this.tofu.rotation.set(0, 0, 0);
    this.tofu.position.set(0, 0, 0);
    this.tofu.scale.setScalar(1);
    this.tofu.visible = true;
    this.flash.visible = false;
    this.look.u.dark.value = 0;
    this.look.u.split.value = 0;
    this.look.u.raw.value = 0;
    this.look.u.gain.value = 1;
    this.look.u.calm.value = this.calm ? 1 : 0;
  }

  private depth(sim: RunSim): number {
    return -sim.cm / 10;
  }

  private sweep(w: Wave, tofuZ: number, tick: number): void {
    if (w.net) return;
    const dur = w.due - w.at;
    const zAt = (t: number) => {
      const p = (t - w.at) / dur;
      return CHEF_Z + 4.4 + (tofuZ - (CHEF_Z + 4.4)) * (p * 0.85 + clamp(p) ** 3 * 0.15);
    };
    const from = Math.max(w.at, Math.min(this.swept, tick));
    for (const l of w.lines) this.props.pass(l, zAt(from) - 0.4, zAt(tick + 1.6));
  }

  onEvent(e: SimEvent, sim: RunSim): void {
    const s = this.sound;
    if (e.type === 'zone') {
      if (e.zone >= 2 && !this.drawn) {
        this.drawn = true;
        this.chef.draw();
        s.draw();
      }
      if (e.zone === 3) this.chef.mood({ grin: 1 });
      if (e.zone === 5) {
        this.room.crack();
        this.chef.flood(1);
        this.bump(0.9);
        s.crash();
        this.punch(0.9);
      }
    } else if (e.type === 'wave') {
      const w = e.wave;
      const first = w.lines[0];
      const beat = w.beat;
      this.cuts.add(w);
      if (w.look === 'iai') {
        this.drawn1 = { w, n: 0 };
        if (beat) {
          this.chef.slash(0, 118);
          s.cross();
          s.slide((w.due - w.at) / 60);
          this.hushed = 1;
        }
      } else if (w.look === 'trio' && !beat) {
        this.chef.slash(0, first.deg, 1.3);
        this.chef.slash(1, first.deg, 1.3);
        s.triple(first.hand);
        s.shoot((w.due - w.at) / 60);
      } else if (w.look === 'bare' && !beat) {
        this.chef.slash(first.hand, first.deg, 1.1);
        s.air();
        if (w.tell) this.tells.push(w.at + w.tell);
      } else if (w.net) {
        this.chef.cross(this.nets++ % 3 === 2, this.calm);
        s.cross();
        s.shoot((w.due - w.at) / 60);
      } else if (w.hidden) {
        const ax = first.d / first.n[0];
        this.chef.chop(first.hand, ax, first.deg);
        s.chop(ax / 2, CHOP_SOUND_DELAY);
      } else if (beat) {
        this.chef.slash(first.hand, first.deg, beat.kind === '*' ? 1.1 : 1.7);
        if (beat.kind === 'x' || beat.kind === 'A' || beat.kind === '*') {
          this.chef.slash(1 - first.hand, 180 - first.deg, beat.kind === '*' ? 1.1 : 1.7);
        }
        s.swish(first.hand, beat.kind === '*' ? 2 : beat.kind === 'x' || beat.kind === 'A' ? 1 : 0, beat.i / beat.of);
      } else {
        s.line(w.zone, first.hand, w.lines.length > 2);
        s.shoot((w.due - w.at) / 60);
        this.chef.slash(first.hand, first.deg, w.zone > 2 ? 1.5 : 1);
        if (w.zone > 1) {
          const other = w.lines.find((l) => l.hand !== first.hand);
          if (other) this.chef.slash(other.hand, other.deg, 1.5);
        }
      }
    } else if (e.type === 'land') {
      if (e.wave.look === 'iai') {
        if (this.drawn1?.w === e.wave) {
          this.drawn1 = null;
          this.chef.sheathed = 1;
        }
        this.hushed = 0;
        s.noto();
        if (e.wave.beat) this.punch(1.2);
      }
      const z = this.depth(sim);
      const isZ5 = sim.zone === 5;
      this.sweep(e.wave, z, e.wave.due);
      this.cuts.land(e.wave, z);
      const py = this.tofu.position.y;
      const isNet = !!e.wave.net;
      if (e.parts.length) this.debris.reseat(e.slip, e.fall);
      e.parts.forEach(({ line, cut }, i) => {
        if (!isNet || i % 2) {
          this.debris.spray(cut.a, cut.b, line.n, py, z, (0.3 + cut.share * 1.2) / Math.sqrt(e.parts.length));
        }
        this.cuts.glow([cut.a[0], cut.a[1] + py], [cut.b[0], cut.b[1] + py], z);
      });
      for (const { poly, line, share } of e.drops.sort((a, b) => b.share - a.share).slice(0, isNet ? 40 : 12)) {
        if (isNet && this.debris.cell(poly, sim.x, py, z)) continue;
        const side = this.debris.fall(poly, line, share, { high: py, tilt: this.tofu.rotation.z, z, x: sim.x, fall: e.fall });
        this.jelly.kick(-side * (2.2 + share * 7), -1.2 - share * 5, (Math.random() - 0.5) * 5);
      }
      if (e.fall > 0.02) this.drop += e.fall;
      if (e.parts.length) {
        const heavy = Math.min(1, (e.lost / (e.lost + e.left)) * 2.6);
        const big = heavy > 0.6;
        s.slice(big);
        if (isNet && e.drops.length > 3) s.dice();
        this.bump(0.16 + heavy * 0.4);
        this.look.u.split.value = this.calm ? 0 : 0.005 + heavy * 0.013;
        if (big && !this.calm) this.slow = isZ5 ? 0.03 : isNet ? 0.13 : 0.09;
        this.flashPos.set(sim.x, 1.0, z);
        this.flashK = Math.max(this.flashK, (isNet || isZ5 ? 55 : 28) * (0.65 + heavy * 0.8));
      } else {
        s.pass(isZ5);
        this.flashPos.set(sim.x, 1.0, z);
        this.flashK = Math.max(this.flashK, isZ5 ? 36 : 16);
      }
    } else if (e.type === 'goal') {
      this.view = 'goal';
      this.since = 0;
      this.drop = 0;
      this.chef.flood(0);
      this.chef.mood({ shock: 1, grin: 0 });
      s.hush();
      this.cuts.quiet();
    } else if (e.type === 'soup') {
      this.view = 'soup';
      this.since = 0;
      this.chef.flood(0);
      this.chef.mood({ grin: 1 });
      this.cuts.quiet();
      this.soupTime.value = 3;
      this.setupSoup();
    }
  }

  private bump(amount: number): void {
    const recent = this.t - this.bumped < 1.1;
    this.bumped = this.t;
    if (!this.calm) this.shake = Math.max(this.shake, recent ? amount * 0.4 : amount);
  }

  private punch(amount: number): void {
    if (!this.calm) this.look.u.gain.value = 1 + amount;
  }

  private flashScreen(amount: number): void {
    if (this.calm) return;
    (this.flash.material as THREE.ShaderMaterial).uniforms.k.value = amount;
    this.flash.visible = true;
  }

  frame(dt: number, sim: RunSim, alpha: number): void {
    if (!this.ready) return;
    this.t += dt;
    const realDt = dt;
    if (this.slow > 0) {
      this.slow -= dt;
      dt *= 0.25;
    }

    const u = this.look.u;
    u.time.value = this.t;
    u.split.value = damp(u.split.value, 0, 9, realDt);
    u.gain.value = damp(u.gain.value, 1, 9, realDt);
    this.shake = damp(this.shake, 0, 6.5, realDt);
    this.flashK = damp(this.flashK, 0, 12, realDt);
    this.shared.uTime.value = this.t;
    this.shared.uFlashK.value = this.calm ? this.flashK * 0.35 : this.flashK;
    this.shared.uFlashPos.value.copy(this.flashPos);
    if (this.flash.visible) {
      const k = (this.flash.material as THREE.ShaderMaterial).uniforms.k;
      k.value = damp(k.value, 0, 8, realDt);
      if (k.value < 0.01) this.flash.visible = false;
    }
    if (this.view === 'goal' || this.view === 'soup') this.since += realDt;
    this.bandNow = this.band > this.bandNow ? damp(this.bandNow, this.band, 7, realDt) : this.band;

    if (this.soupScene && this.view === 'soup' && this.since > SOUP_T) {
      this.soupTime.value += realDt;
      u.raw.value = 1;
      this.updateSoupCam();
      this.look.render(this.soupScene, this.soupCam);
      return;
    }

    const tofuZ = this.view === 'title' ? 0 : (-Math.min(TOTAL_TICKS, sim.tick + (sim.over ? 0 : alpha)) / 60) * 0.5;
    const tofuX = this.view === 'title' ? 0 : sim.ahead(alpha);
    const next = this.view === 'run' ? sim.next : null;
    for (const h of [0, 1]) {
      this.chef.ready(
        h,
        next && (next.last || next.net || (next.zone < 5 && next.hand === h)) ? next.wait / 60 : 9,
        next?.last ? 0.75 : next?.net ? 0.42 : undefined
      );
    }

    this.perform(sim, alpha, realDt);
    this.updateTofu(dt, sim, tofuX, tofuZ);
    if (this.view === 'goal') this.playGoal(sim);
    else if (this.view === 'soup') this.playSoup(realDt, sim);

    this.watchPt.copy(this.tofu.position);
    this.watchPt.y += 0.9;
    this.chef.watch(this.watchPt);
    this.chef.step(this.view === 'run' ? realDt : dt);
    this.room.beam(this.view !== 'goal' || this.since < CROUCH_T);
    this.room.step(dt, tofuZ, this.h * this.look.gl.getPixelRatio());
    this.cuts.step(realDt, sim.tick + alpha, tofuZ, this.thin, this.calm);
    if (this.view === 'run') {
      for (const w of sim.waves) this.sweep(w, tofuZ, sim.tick);
    }
    this.swept = sim.tick;
    this.props.step(dt, tofuZ + CAM_DIST + 1);

    const poly = this.shownPoly;
    if (poly) {
      this.spot.x = tofuX;
      this.spot.l = tofuX + polyMinX(poly);
      this.spot.r = tofuX + polyMaxX(poly);
      this.spot.back = tofuZ - TOFU_DEPTH / 2;
      this.spot.front = tofuZ + TOFU_DEPTH / 2;
    }
    this.debris.step(dt, tofuZ + CAM_DIST, realDt, poly && this.view === 'run' ? this.spot : null, this.tofu.position.y);
    this.updateCamera(realDt, tofuX, tofuZ);
    this.shared.uCam.value.copy(this.cam.position);
    this.updateLights(tofuZ);

    const prevGain = u.gain.value;
    u.gain.value = prevGain * (1 - 0.52 * this.quiet);
    this.look.render(this.scene, this.cam);
    u.gain.value = prevGain;
  }

  private perform(sim: RunSim, alpha: number, realDt: number): void {
    const tick = sim.tick + (sim.over ? 0 : alpha);
    const d1 = this.drawn1;
    if (d1 && this.view === 'run') {
      const shows = d1.w.show ?? [0];
      while (!d1.w.beat && d1.n < shows.length && tick >= d1.w.at + shows[d1.n]) {
        this.chef.slash(0, d1.w.lines[d1.n].deg);
        this.sound.slip(d1.n);
        this.bump(0.12);
        d1.n++;
        if (d1.n === shows.length) this.sound.slide((d1.w.due - d1.w.at - shows[d1.n - 1]) / 60);
      }
      const last = d1.w.at + shows[shows.length - 1];
      this.chef.sheathed = tick < last + 4 ? 0 : clamp((tick - last - 4) / Math.max(1, d1.w.due - last - 4));
    } else if (this.view !== 'run') {
      this.drawn1 = null;
      this.hushed = 0;
    }
    while (this.tells.length && tick >= this.tells[0]) {
      this.tells.shift();
      if (this.view === 'run') this.sound.tell();
    }
    this.quiet = damp(this.quiet, this.calm ? this.hushed * 0.5 : this.hushed, this.hushed ? 5 : 14, realDt);
  }

  private updateTofu(dt: number, sim: RunSim, x: number, z: number): void {
    const poly = sim.poly;
    if (this.shownPoly !== poly) {
      this.shownPoly = poly;
      this.body.set(poly);
    }
    const h = polyMaxY(poly);
    const dx = x - this.wasX;
    const vx = dt > 0 ? clamp(dx / dt / 60, -0.09, 0.09) : 0;
    this.wasX = x;
    if (dt > 0) {
      const firm = this.view === 'run' && sim.waves.length ? clamp((16 - sim.waves[0].due + sim.tick) / 8) : 0;
      this.jelly.step(dt, dx, h, firm);
    }
    if (this.view === 'goal' || (this.view === 'soup' && this.cubes)) return;

    if (this.view === 'run' || this.view === 'title') {
      const prevStep = Math.floor(this.stride * 2);
      this.stride += dt * (this.view === 'title' ? 0.9 : 1.75);
      if (Math.floor(this.stride * 2) !== prevStep && this.view === 'run' && dt > 0) {
        this.jelly.kick(0, -0.55);
      }
    }
    const phase = this.stride * Math.PI * 2;
    const sn = Math.sin(phase);
    const bob = Math.abs(sn) * 0.045;
    this.tofu.position.set(x, bob, z);
    this.tofu.rotation.set(Math.cos(phase * 2) * 0.022, sn * 0.075 - vx * 0.9, -sn * 0.035);

    if (this.drop > 0) {
      this.dropV += 17 * dt;
      this.drop -= this.dropV * dt;
      if (this.drop <= 0) {
        this.drop = 0;
        this.jelly.kick(0, -2.4 - this.dropV * 1.3, 1.5);
        this.sound.thud(Math.min(1, this.dropV / 5), true);
        this.dropV = 0;
      }
    }
    this.tofu.position.y = Math.max(bob, this.drop);
  }

  private updateLights(tofuZ: number): void {
    this.key.position.set(1.2, 13, tofuZ + 3.2);
    this.key.target.position.set(0, 0, tofuZ - 1.2);
    this.key.target.updateMatrixWorld();
    this.fill.position.set(-5, 7, tofuZ + 9);
    this.fill.target.position.set(0, 1, tofuZ - 4);
    this.fill.target.updateMatrixWorld();

    const p = this.tofu.position;
    const poly = this.shownPoly;
    const h = Math.max(0, p.y);
    this.under.visible = this.tofu.visible && h < 2.4 && !!poly;
    if (poly) {
      const l = polyMinX(poly);
      const r = polyMaxX(poly);
      this.under.position.set(p.x + (l + r) / 2, 0.004, p.z);
      this.under.rotation.y = this.tofu.rotation.y;
      this.under.set((r - l) / 2 - 0.03, TOFU_DEPTH / 2 - 0.03, 0, 0.95 * Math.max(0, 1 - h / 2.4));
    }

    if (this.view === 'goal') {
      this.key.position.set(2.5, 17, CHEF_Z + 8);
      this.key.target.position.set(0, 6, CHEF_Z + 1.5);
      this.key.target.updateMatrixWorld();
    }

    const flicker =
      this.room.cracked && this.view !== 'soup' && !this.calm
        ? 0.84 + 0.16 * Math.sin(this.t * 5.3) * Math.sin(this.t * 3.1)
        : 1;
    const cfg = CHEF_LIGHTING[this.who];
    this.key.intensity = 2.2 * flicker;
    this.rim.intensity = cfg[2] * flicker;
    this.cool.intensity = cfg[3];
    this.shared.uKeyCol.value.set(cfg[0]).multiplyScalar(1.6 * flicker);
    this.shared.uRimCol.value.set(cfg[1]).multiplyScalar(cfg[2] * 0.45 * flicker);
    this.shared.uTubeCol.value.set('#fff1dc').multiplyScalar(2.9 * flicker);
    this.shared.uWet.value = this.room.cracked ? 1.0 : 0.85;
  }

  private updateCamera(dt: number, tofuX: number, tofuZ: number): void {
    const cam = this.cam;
    const wide = cam.aspect > 0.8;
    const prog = clamp(-tofuZ / 30);
    const s = this.t;
    const sh = this.shake;
    let eye: THREE.Vector3;
    let aim: THREE.Vector3;
    let snap = false;
    let lift = 0;

    if (this.view === 'title') {
      eye = this.wantEye.set(Math.sin(s * 0.16) * 0.35 + (wide ? 1.2 : 0.25), 3.15 + Math.sin(s * 0.23) * 0.1, 8.3);
      aim = this.wantAim.set(wide ? 2.6 : -0.15, wide ? 1.6 : -0.2, -30);
      snap = this.drewAt < 0;
    } else if (this.view === 'goal' && this.since > CROUCH_T) {
      const since = this.since - CROUCH_T;
      const pull = ease.both(Math.max(0, this.since - BONK_T - 0.25));
      const mult = wide ? 1 : 1.12;
      const cov = this.cover;
      eye = this.wantEye.set(
        lerp(9.6 * mult, wide ? 2.6 : 2, pull),
        lerp(6.8, 3.9, pull),
        CHEF_Z + lerp(6.2 * mult, wide ? 13.5 : 14.6, pull)
      );
      aim = this.wantAim.set(
        lerp(wide ? -1.2 : -0.1, wide ? (3.4 * cov) / 0.42 : 0, pull),
        lerp(7, wide ? 2.5 : 2.3 - 5.6 * cov, pull),
        CHEF_Z + lerp(1.9, 3.2, pull)
      );
      snap = !this.bonked && since < 0.05;
    } else {
      eye = this.wantEye.set(tofuX * 0.3, lerp(4.15, 3.75, prog), tofuZ + CAM_DIST);
      aim = this.wantAim.set(tofuX * 0.16, lerp(2.45, 3.4, prog) - (wide ? 1 : 0), tofuZ - 18 + prog * 6);
      if (this.view === 'goal') eye.z -= ease.both(this.since / CROUCH_T) * 1.2;
      snap = this.drewAt < 0;
      lift = wide ? 0 : PORTRAIT_LIFT;
    }

    this.drewAt = 1;
    if (snap || dt <= 0) {
      this.eye.copy(eye);
      this.aim.copy(aim);
    } else {
      const lam = this.view === 'title' ? 2 : 14;
      for (const k of ['x', 'y', 'z'] as const) {
        this.eye[k] = damp(this.eye[k], eye[k], k === 'z' && this.view === 'run' ? 60 : lam, dt);
        this.aim[k] = damp(this.aim[k], aim[k], k === 'z' && this.view === 'run' ? 60 : lam, dt);
      }
    }

    this.lift = snap || dt <= 0 || !lift ? lift : damp(this.lift, lift, 14, dt);
    if (this.lift > 1e-4) cam.setViewOffset(this.w, this.h, 0, this.lift * this.h, this.w, this.h);
    else if (cam.view?.enabled) cam.clearViewOffset();

    cam.position.copy(this.eye);
    this.kick.set(Math.sin(s * 47) * 0.5 + Math.sin(s * 71) * 0.5, Math.sin(s * 53 + 1) * 0.6 + Math.sin(s * 31) * 0.4, 0);
    cam.position.addScaledVector(this.kick, sh * 0.22);
    cam.lookAt(this.aim);
    cam.rotateZ(Math.sin(s * 43) * sh * 0.02);
  }

  private playGoal(sim: RunSim): void {
    const t = this.since;
    const tofu = this.tofu;
    const pct = sim.left / FULL_SCORE;
    const h = polyMaxY(sim.poly);
    const brow = this.chef.brow();
    if (t < CROUCH_T) {
      const k = ease.both(t / CROUCH_T);
      this.jelly.uniforms.jelly.value[1] = -0.22 * k;
      tofu.position.set(sim.x, 0, -30);
      tofu.rotation.set(0, 0, 0);
      return;
    }
    if (!this.leapt) {
      this.leapt = true;
      this.sound.leap();
    }
    if (t < BONK_T || !this.bonked) {
      const p = Math.min(1, (t - CROUCH_T) / 0.57);
      const k = ease.in(p) * 0.35 + p * 0.65;
      const dst = brow.clone().add(v3(0, -h * 0.45, 0.62));
      tofu.position.set(lerp(sim.x, dst.x, k), lerp(0, dst.y, k) + Math.sin(p * Math.PI) * 1.9, lerp(-30, dst.z, k));
      tofu.rotation.set(-k, k * 0.25, k * 0.72);
      this.jelly.uniforms.jelly.value[1] = 0.16 * Math.sin(p * Math.PI);
      if (t < BONK_T) return;
    }
    if (!this.bonked) {
      this.bonked = true;
      this.chef.bonk(pct);
      this.sound.gon();
      this.bump(1.1);
      this.punch(1.1);
      this.look.u.split.value = this.calm ? 0 : 0.03;
      this.slow = this.calm ? 0 : 0.22;
      this.jelly.kick(2, -7, 5);
      this.debris.spray([-0.3, brow.y - 0.3], [0.3, brow.y + 0.3], [1, 0.2], brow.x, brow.z + 0.3, 0.7);
      this.hitAt.copy(tofu.position);
      this.hitTurn.copy(tofu.quaternion);
    }
    if (t > 1.54) this.chef.collapse();
    if (t > 2.04 && !this.fell) {
      this.fell = true;
      this.sound.thud(0, true);
      this.bump(0.7);
      this.debris.spray([-1.2, 0.1], [1.2, 0.1], [0, 1], 0, CHEF_Z + 3.4, 0.5);
    }
    const p = clamp((t - BONK_T - 0.12) / 1.18);
    const crown = this.chef.crown();
    tofu.position.lerpVectors(this.hitAt, crown, ease.both(p));
    tofu.position.y = lerp(this.hitAt.y, crown.y, p) + Math.sin(p * Math.PI) * 3.2;
    tofu.quaternion.slerpQuaternions(this.hitTurn, this.stand, ease.both(clamp(p * 1.15)));
    if (p >= 1 && !this.landed) {
      this.landed = true;
      this.jelly.kick(1.8, -7, 3);
      this.sound.thud(0, false);
    }
  }

  private playSoup(dt: number, sim: RunSim): void {
    const t = this.since;
    if (t > 0.16 && !this.cubes) {
      this.cubes = true;
      this.tofu.updateMatrixWorld(true);
      this.debris.dice({ poly: sim.poly, m: this.tofu.matrixWorld.clone() });
      this.tofu.visible = false;
      this.sound.dice();
      this.punch(0.7);
      this.bump(0.4);
    }
    if (t > 0.99 && t - dt <= 0.99) {
      this.flashScreen(1.6);
      this.sound.soup();
    }
  }

  private setupSoup(): void {
    const portrait = this.w / this.h < 0.9;
    const kind = portrait ? 'tall' : 'wide';
    if (kind === this.soupKind) return;
    this.soupKind = kind;
    const tex = portrait ? this.tex.soupTall : this.tex.soupWide;
    const img = tex.image as HTMLCanvasElement;
    const aspect = img.width / img.height;

    if (!this.soupScene) {
      this.soupScene = new THREE.Scene();
      this.soupPlate = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
      this.soupScene.add(this.soupPlate);
      this.soupCam.position.z = 2;
      this.soupSteam = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          depthTest: false,
          uniforms: { time: this.soupTime },
          vertexShader: 'varying vec2 vu; void main() { vu = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: /* glsl */ `
            uniform float time;
            varying vec2 vu;
            float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
            float n(vec2 p) {
              vec2 i = floor(p), f = fract(p);
              f = f * f * (3.0 - 2.0 * f);
              return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y);
            }
            float fb(vec2 p) { return n(p) * 0.6 + n(p * 2.03 + 7.1) * 0.4; }
            void main() {
              float y = vu.y;
              float x = vu.x - 0.5 - (n(vec2(y * 1.5 - time * 0.10, time * 0.04)) - 0.5) * 0.5 * y;
              float wide = mix(0.15, 0.40, y);
              float k = exp(-x * x / (wide * wide)) * smoothstep(0.0, 0.14, y) * (1.0 - smoothstep(0.42, 1.0, y));
              if (k < 0.004) { gl_FragColor = vec4(0.0); return; }
              vec2 q = vec2(x * 3.4, y * 1.5 - time * 0.15);
              q.x += (fb(q * 1.1 + vec2(3.0, time * 0.05)) - 0.5) * 1.2;
              float d = smoothstep(0.40, 0.78, fb(q * vec2(1.6, 0.85)) * 0.8 + n(q * vec2(6.5, 3.4) + 3.7) * 0.2);
              float thin = pow(1.0 - abs(2.0 * fb(q * vec2(2.7, 1.15) + 5.0) - 1.0), 2.5);
              gl_FragColor = vec4(1.0, 0.95, 0.88, d * (0.55 + thin * 0.75) * k * 0.34);
            }`,
        })
      );
      this.soupSteam.frustumCulled = false;
      this.soupScene.add(this.soupSteam);
    }

    const mat = this.soupPlate!.material as THREE.MeshBasicMaterial;
    mat.map = tex;
    mat.needsUpdate = true;
    this.soupPlate!.scale.set(aspect, 1, 1);
    if (portrait) {
      this.soupSteam!.scale.set(0.5, 0.58, 1);
      this.soupSteam!.position.set(0.01, 0.36, 0.02);
    } else {
      this.soupSteam!.scale.set(0.95, 0.64, 1);
      this.soupSteam!.position.set(-0.2, 0.25, 0.02);
    }
  }

  private updateSoupCam(): void {
    const cam = this.soupCam;
    const aspect = this.w / this.h;
    const imgAspect = this.soupPlate!.scale.x;
    const r = this.since - SOUP_T;
    const zoom = 1.07 - 0.07 * ease.out(r / 5);
    cam.aspect = aspect;
    const h = (Math.min(1, imgAspect / aspect) / zoom) * 0.985;
    cam.fov = (2 * Math.atan(h / 4) * 180) / Math.PI;
    cam.position.y = 0;
    cam.position.x = this.kick.x * this.shake * 0.02;
    cam.updateProjectionMatrix();
  }
}

