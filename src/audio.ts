class RateLimiter {
  private at: number[] = [];
  constructor(private gap: number, private most: number, private span: number) {}
  pass(now: number): boolean {
    if (this.at.length && now < this.at[this.at.length - 1]) this.at.length = 0;
    while (this.at.length && now - this.at[0] >= this.span) this.at.shift();
    if (this.at.length >= this.most) return false;
    if (this.at.length && now - this.at[this.at.length - 1] < this.gap) return false;
    this.at.push(now);
    return true;
  }
}

export class SoundEngine {
  on = true;
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private out: DynamicsCompressorNode | null = null;
  private noise: AudioBuffer | null = null;
  private thuds = new RateLimiter(0, 8, 0.5);
  private clinks = new RateLimiter(0, 12, 0.5);
  private panner: AudioNode | null = null;
  private beatIdx = -1;

  wake(): void {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        return;
      }
      this.out = this.ctx.createDynamicsCompressor();
      this.out.connect(this.ctx.destination);
      this.clear();
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  clear(): void {
    if (!this.ctx || !this.out) return;
    this.bus?.disconnect();
    this.bus = this.ctx.createGain();
    this.bus.gain.value = this.on ? 0.8 : 0;
    this.bus.connect(this.out);
    this.beatIdx = -1;
  }

  mute(muted: boolean): void {
    this.on = !muted;
    if (this.ctx && this.bus) {
      this.bus.gain.setTargetAtTime(muted ? 0 : 0.8, this.ctx.currentTime, 0.02);
    }
  }

  rest(): void {
    this.ctx?.suspend().catch(() => {});
  }

  private room(limiter: RateLimiter): boolean {
    return !!this.ctx && this.on && limiter.pass(this.ctx.currentTime);
  }

  private side(pan: number, fn: () => void): void {
    if (!this.ctx || !this.on || !this.bus) return;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(this.bus);
    this.panner = p;
    fn();
    this.panner = null;
  }

  private tone(
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    delay = 0,
    type: OscillatorType = 'sine',
    attack = 0.004
  ): void {
    const c = this.ctx;
    const dst = this.panner ?? this.bus;
    if (!c || !this.on || !dst) return;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(g);
    g.connect(dst);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private hiss(
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    delay = 0,
    q = 1,
    type: BiquadFilterType = 'bandpass',
    attack = 0.004
  ): void {
    const c = this.ctx;
    const dst = this.panner ?? this.bus;
    if (!c || !this.on || !dst || !this.noise) return;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    const filt = c.createBiquadFilter();
    const g = c.createGain();
    src.buffer = this.noise;
    src.loop = true;
    filt.type = type;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(f0, t);
    filt.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0008, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(dst);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  /** Subtle procedural taiko pulse synced to run progress */
  followRun(seconds: number): void {
    if (!this.ctx || !this.on || this.ctx.state !== 'running') return;
    const zone = Math.min(5, Math.floor(seconds / 10));
    const bpm = [96, 108, 120, 114, 132, 148][zone];
    const idx = Math.floor((seconds * bpm) / 60);
    if (idx === this.beatIdx) return;
    this.beatIdx = idx;
    const bar = idx % 4;
    if (bar === 0) {
      this.tone(110, 52, 0.19, 0.12 + zone * 0.015, 0, 'sine', 0.006);
      this.hiss(420, 160, 0.08, 0.05, 0, 1.1, 'lowpass');
    } else if (bar === 2 && zone >= 1) {
      this.tone(132, 68, 0.13, 0.07 + zone * 0.01, 0, 'sine', 0.004);
    }
    if (zone >= 3 && bar % 2 === 1) {
      this.tone(1480, 1380, 0.035, 0.028, 0, 'triangle', 0.001); // wood clapper tick
    }
  }

  clink(big: boolean): void {
    if (!this.room(this.clinks)) return;
    const f = 1900 + Math.random() * 1500;
    this.tone(f, f * 0.97, big ? 0.34 : 0.16, big ? 0.11 : 0.06, 0, 'triangle');
    this.tone(f * 2.71, f * 2.6, 0.12, 0.04);
    if (big) this.hiss(6800, 2600, 0.1, 0.12, 0, 1, 'highpass', 0.002);
  }

  soup(): void {
    this.hiss(700, 260, 0.5, 0.32, 0, 0.8, 'lowpass', 0.02);
    for (const [d, f] of [[0.02, 520], [0.16, 660], [0.27, 590], [0.44, 740], [0.58, 620]]) {
      this.tone(f, f * 1.9, 0.09, 0.16, d);
      this.hiss(1300, 500, 0.06, 0.1, d, 1.2, 'lowpass');
    }
    this.hiss(340, 300, 3.6, 0.07, 0.5, 0.7, 'lowpass', 0.8);
    this.tone(392, 391, 1.6, 0.06, 0.9, 'sine', 0.05);
    this.tone(587, 586, 1.9, 0.05, 1.08, 'sine', 0.05);
  }

  line(zone: number, hand: number, multi: boolean): void {
    const f = zone < 3 ? 1500 + zone * 260 : hand ? 2300 : 1850;
    this.tone(f, f * 0.95, 0.09, 0.34, 0, 'triangle');
    this.tone(f * 2, f * 1.95, 0.07, 0.12);
    if (multi) {
      this.tone(2300, 2200, 0.12, 0.34, 0.05, 'triangle');
      this.tone(740, 700, 0.16, 0.2);
    }
  }

  shoot(dur: number): void {
    this.hiss(6200, 2400, 0.12, 0.16, 0, 1.2, 'highpass');
    this.hiss(900, 5200, dur + 0.07, 0.3, 0, 1.5, 'bandpass', Math.max(0.01, dur));
  }

  chop(x: number, delay: number): void {
    const k = 1 + x * 0.38;
    this.side(x * 0.95, () => {
      this.hiss(5200 * k, 1800, 0.09, 0.22, 0, 1, 'highpass');
      this.tone(430 * k, 190 * k, 0.13, 0.62, delay, 'triangle', 0.002);
      this.tone(1480 * k, 1390 * k, 0.2, 0.16, delay, 'sine', 0.002);
      this.hiss(2100 * k, 500, 0.07, 0.5, delay, 1.2, 'bandpass', 0.002);
    });
  }

  swish(hand: number, kind: number, p: number): void {
    const k = (hand ? 1.18 : 1) * (1 + p * 0.5);
    this.side(hand ? 0.45 : -0.45, () => {
      this.hiss(6400 * k, 1500 * k, kind ? 0.16 : 0.085, kind ? 0.42 : 0.26, 0, 0.9, 'bandpass', 0.004);
      this.tone(2100 * k, 1980 * k, 0.06, 0.07);
    });
    if (kind) {
      this.tone(820, 560, 0.16, 0.16, 0.01, 'triangle');
      this.hiss(3000, 700, 0.18, 0.3, 0.02, 0.8);
    }
    if (kind > 1) {
      this.tone(110, 40, 0.5, 0.5);
      this.hiss(700, 5200, 0.74, 0.34, 0.02, 1.4, 'bandpass', 0.68);
    }
  }

  pass(soft = false): void {
    if (soft) {
      this.hiss(5200, 1500, 0.08, 0.26, 0, 0.9);
      this.tone(2600, 2300, 0.05, 0.1);
    } else {
      this.hiss(3600, 500, 0.2, 0.42, 0, 0.8);
      this.hiss(2400, 1800, 0.05, 0.4, 0.015, 5);
      this.tone(320, 170, 0.1, 0.3, 0.015, 'triangle');
    }
  }

  slice(heavy: boolean): void {
    this.hiss(9000, 2600, heavy ? 0.2 : 0.13, heavy ? 0.62 : 0.42, 0, 0.7, 'highpass', 0.002);
    this.tone(4200, 3500, heavy ? 0.5 : 0.24, 0.07);
    this.tone(6300, 5900, 0.3, 0.03);
    if (heavy) {
      this.tone(150, 42, 0.42, 0.5, 0.09);
      this.hiss(500, 130, 0.34, 0.34, 0.1, 0.7, 'lowpass', 0.02);
    }
  }

  thud(power: number, big: boolean): void {
    if (!this.room(this.thuds)) return;
    const v = 0.3 + power * 0.6;
    this.tone(big ? 125 : 190, big ? 48 : 74, 0.19, v);
    this.tone(big ? 290 : 410, big ? 120 : 170, 0.1, v * 0.6, 0, 'triangle');
    this.hiss(big ? 900 : 1300, 260, 0.13, v * 1.5, 0, 0.9, 'lowpass', 0.006);
    this.hiss(2300, 800, 0.07, v * 0.5, 0.02, 1.5);
  }

  hush(): void {
    this.hiss(180, 90, 1.1, 0.2, 0, 0.8, 'lowpass', 0.3);
  }

  draw(): void {
    this.hiss(2600, 7200, 0.34, 0.3, 0, 3, 'bandpass', 0.2);
    for (const [f, v, d] of [[3520, 0.12, 0.9], [5274, 0.07, 0.7], [7040, 0.04, 0.5]]) {
      this.tone(f, f, d, v, 0.26);
    }
  }

  cross(): void {
    this.hiss(7600, 1500, 0.13, 0.5, 0, 1, 'highpass', 0.003);
    this.hiss(7000, 1200, 0.13, 0.4, 0.03, 1, 'highpass', 0.003);
    this.tone(4300, 4200, 0.42, 0.08, 0.02);
  }

  crash(): void {
    this.tone(92, 30, 0.9, 0.7);
    this.hiss(420, 70, 0.9, 0.6, 0, 0.7, 'lowpass', 0.01);
    this.hiss(5200, 900, 0.3, 0.4, 0.02, 0.8);
    for (const [f, d, v] of [[1240, 0.18, 0.16], [1710, 0.3, 0.13], [930, 0.42, 0.15], [2210, 0.5, 0.08], [1460, 0.66, 0.08]]) {
      this.tone(f, f * 0.98, 0.5, v, d, 'triangle');
      this.tone(f * 2.76, f * 2.7, 0.3, v * 0.4, d);
    }
  }

  slip(i: number): void {
    this.hiss(9200, 2400, 0.11, 0.38, 0, 0.8, 'highpass', 0.002);
    this.tone(3140 + i * 210, 3000 + i * 210, 0.3, 0.09, 0, 'sine', 0.002);
  }

  slide(dur: number): void {
    this.hiss(1900, 5200, Math.max(0.05, dur), 0.085, 0, 2.4, 'bandpass', Math.max(0.01, dur * 0.7));
  }

  noto(): void {
    this.tone(2350, 2300, 0.5, 0.26, 0, 'triangle', 0.001);
    this.tone(4720, 4680, 0.7, 0.12, 0, 'sine', 0.001);
    this.tone(7060, 7030, 0.4, 0.05, 0, 'sine', 0.001);
    this.hiss(5200, 1800, 0.04, 0.4, 0, 1, 'bandpass', 0.001);
    this.tone(180, 90, 0.09, 0.3, 0, 'triangle', 0.001);
  }

  triple(hand: number): void {
    for (let i = 0; i < 3; i++) {
      this.hiss(7000 - i * 900, 1700, 0.12, 0.26, i * 0.035, 0.9);
      this.tone(1500 + i * 330 + hand * 120, 1420 + i * 330, 0.12, 0.2, i * 0.035, 'triangle');
    }
  }

  air(power = 1): void {
    this.hiss(420, 130, 0.26, 0.34 * power, 0, 0.8, 'lowpass', 0.02);
    this.hiss(2600, 700, 0.16, 0.16 * power, 0.02, 0.8);
    this.tone(74, 44, 0.3, 0.34 * power);
  }

  tell(): void {
    this.tone(1244, 1210, 0.07, 0.17, 0, 'triangle', 0.001);
    this.tone(622, 600, 0.09, 0.15, 0, 'sine', 0.001);
  }

  leap(): void {
    this.hiss(500, 2600, 0.34, 0.3, 0.1, 2, 'bandpass', 0.24);
  }

  dice(): void {
    this.hiss(9800, 4200, 0.16, 0.5, 0, 0.7, 'highpass', 0.002);
    for (const [f, v, d] of [[2637, 0.16, 0.9], [3951, 0.1, 0.7], [5274, 0.06, 0.6]]) {
      this.tone(f, f, d, v);
    }
    for (let i = 0; i < 16; i++) {
      const d = 0.28 + i * 0.034 + Math.random() * 0.03;
      const v = 0.22 * (1 - i / 20);
      this.tone(300 - i * 5 + Math.random() * 60, 130, 0.07, v, d, 'triangle');
      this.hiss(1500, 500, 0.05, v * 0.8, d, 1, 'lowpass');
    }
  }

  gon(): void {
    this.hiss(1800, 260, 0.09, 0.5, 0, 0.8, 'lowpass', 0.002);
    for (const [f, d, v] of [[172, 0.62, 0.95], [259, 0.3, 0.7], [431, 0.2, 0.5], [688, 0.1, 0.32]]) {
      this.tone(f, f * 0.985, d, v);
    }
  }

  tap(): void {
    this.tone(660, 880, 0.08, 0.3, 0, 'triangle');
  }
}

