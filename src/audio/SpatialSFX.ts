/**
 * All 12 procedural spatial micro-SFX defined in HOLO-DECK 09 Section 3.2.
 * Routed through sfxBus -> DynamicsCompressorNode (-1dB limiter) -> sfxGain -> master.
 */
export class SpatialSFX {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.65;
  private lastWhooshTime = 0;

  attachContext(ctx: AudioContext, destination: AudioNode): void {
    if (this.ctx === ctx) return;
    this.ctx = ctx;

    // -1dB hard limiter preventing clipping
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 2;
    limiter.ratio.value = 16;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.08;

    const gain = ctx.createGain();
    gain.gain.value = this.volume;

    gain.connect(limiter);
    limiter.connect(destination);

    this.sfxGain = gain;
    this.limiter = limiter;

    const len = Math.floor(ctx.sampleRate * 0.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  private ready(): { ctx: AudioContext; out: AudioNode } | null {
    if (!this.ctx || !this.sfxGain || this.volume <= 0.005) return null;
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return { ctx: this.ctx, out: this.sfxGain };
  }

  private makePanner(ctx: AudioContext, out: AudioNode, pan: number): StereoPannerNode {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(out);
    return p;
  }

  /** #1 Hand enters camera view — crisp radar double beep */
  handLock(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;
    [980, 1480].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t + i * 0.065);
      g.gain.setValueAtTime(0.001, t + i * 0.065);
      g.gain.linearRampToValueAtTime(0.11, t + i * 0.065 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.065 + 0.06);
      osc.connect(g);
      g.connect(out);
      osc.start(t + i * 0.065);
      osc.stop(t + i * 0.065 + 0.07);
    });
  }

  /** #2 PINCH grab — magnetic crystal ping with stereo pan */
  pinchGrab(pan = 0): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const panner = this.makePanner(ctx, out, pan);
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc2.type = "sine";
    osc.frequency.setValueAtTime(1620, t);
    osc.frequency.exponentialRampToValueAtTime(2180, t + 0.045);
    osc2.frequency.setValueAtTime(3240, t);

    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);

    osc.connect(g);
    osc2.connect(g);
    g.connect(panner);
    osc.start(t);
    osc2.start(t);
    osc.stop(t + 0.16);
    osc2.stop(t + 0.16);
  }

  /** #3 High-speed spin Doppler whoosh */
  spinWhoosh(speed01: number): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;
    const now = performance.now();
    if (now - this.lastWhooshTime < 150) return;
    this.lastWhooshTime = now;

    const { ctx, out } = r;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 3.2;
    f.frequency.setValueAtTime(280 + speed01 * 700, t);
    f.frequency.exponentialRampToValueAtTime(160, t + 0.18);

    const g = ctx.createGain();
    const amp = 0.025 + speed01 * 0.08;
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);

    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t);
    src.stop(t + 0.21);
  }

  /** #4 PALM explode — sub drop + hydraulic hiss + ascending triad */
  explode(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    // Sub-bass drop
    const sub = ctx.createOscillator();
    const subG = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(135, t);
    sub.frequency.exponentialRampToValueAtTime(32, t + 0.45);
    subG.gain.setValueAtTime(0.001, t);
    subG.gain.linearRampToValueAtTime(0.38, t + 0.015);
    subG.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    sub.connect(subG);
    subG.connect(out);
    sub.start(t);
    sub.stop(t + 0.52);

    // Hydraulic hiss
    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.setValueAtTime(1200, t);
      f.frequency.exponentialRampToValueAtTime(4800, t + 0.3);
      f.Q.value = 1.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.16, t + 0.03);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      n.connect(f);
      f.connect(ng);
      ng.connect(out);
      n.start(t);
      n.stop(t + 0.38);
    }

    // Expanding futuristic triad
    [293.66, 440, 659.25].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t + i * 0.04);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.06, t + 0.45);
      g.gain.setValueAtTime(0.001, t + i * 0.04);
      g.gain.linearRampToValueAtTime(0.09, t + i * 0.04 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
      osc.connect(g);
      g.connect(out);
      osc.start(t + i * 0.04);
      osc.stop(t + 0.55);
    });
  }

  /** #5 FIST magnetic lock — reverse sweep + heavy double metallic clack */
  lock(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    // Reverse suction sweep
    const sweep = ctx.createOscillator();
    const sg = ctx.createGain();
    sweep.type = "sawtooth";
    sweep.frequency.setValueAtTime(62, t);
    sweep.frequency.exponentialRampToValueAtTime(540, t + 0.18);
    const sf = ctx.createBiquadFilter();
    sf.type = "lowpass";
    sf.frequency.setValueAtTime(420, t);
    sf.frequency.exponentialRampToValueAtTime(2200, t + 0.18);
    sg.gain.setValueAtTime(0.01, t);
    sg.gain.exponentialRampToValueAtTime(0.14, t + 0.17);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
    sweep.connect(sf);
    sf.connect(sg);
    sg.connect(out);
    sweep.start(t);
    sweep.stop(t + 0.22);

    // Double mechanical lock clack
    [0.18, 0.235].forEach((off, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square";
      o.frequency.setValueAtTime(i === 0 ? 185 : 270, t + off);
      o.frequency.exponentialRampToValueAtTime(70, t + off + 0.045);
      g.gain.setValueAtTime(0.19, t + off);
      g.gain.exponentialRampToValueAtTime(0.001, t + off + 0.055);
      o.connect(g);
      g.connect(out);
      o.start(t + off);
      o.stop(t + off + 0.06);
    });
  }

  /** #6 SWIPE module switch — directional bandpass noise sweep */
  swipe(dir: "left" | "right"): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 2.6;
    f.frequency.setValueAtTime(dir === "left" ? 3200 : 420, t);
    f.frequency.exponentialRampToValueAtTime(dir === "left" ? 420 : 3200, t + 0.24);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(dir === "left" ? 0.85 : -0.85, t);
    panner.pan.linearRampToValueAtTime(dir === "left" ? -0.85 : 0.85, t + 0.24);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);

    src.connect(f);
    f.connect(g);
    g.connect(panner);
    panner.connect(out);
    src.start(t);
    src.stop(t + 0.28);
  }

  /** #7 Earth beacon lock — cold satellite telemetry ping + decode chirp */
  beaconLock(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;
    [1320, 1760, 2640].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(freq, t + i * 0.042);
      g.gain.setValueAtTime(0.001, t + i * 0.042);
      g.gain.linearRampToValueAtTime(0.09, t + i * 0.042 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.042 + 0.08);
      o.connect(g);
      g.connect(out);
      o.start(t + i * 0.042);
      o.stop(t + i * 0.042 + 0.09);
    });
  }

  /** #8 ISS pass / seismic alert — restrained deep-space pulse */
  intelAlert(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(165, t + 0.35);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.11, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + 0.4);
  }

  /** #9 Single-finger hover / mechanical micro-switch tick */
  hoverTick(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "triangle";
    o.frequency.setValueAtTime(2100, t);
    o.frequency.exponentialRampToValueAtTime(880, t + 0.025);
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + 0.038);
  }

  /** #10 Theme switch (X) — clear prism harmonic dyad */
  themeSwitch(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;
    [587.33, 880, 1174.66].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(freq, t + i * 0.028);
      g.gain.setValueAtTime(0.001, t + i * 0.028);
      g.gain.linearRampToValueAtTime(0.085, t + i * 0.028 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.028 + 0.24);
      o.connect(g);
      g.connect(out);
      o.start(t + i * 0.028);
      o.stop(t + i * 0.028 + 0.26);
    });
  }

  /** #11 Drop new .glb model — layered holographic scan materialize */
  modelConstruct(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;
    [196, 293.66, 392, 587.33].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(freq, t + i * 0.075);
      o.frequency.exponentialRampToValueAtTime(freq * 1.12, t + i * 0.075 + 0.16);
      g.gain.setValueAtTime(0.001, t + i * 0.075);
      g.gain.linearRampToValueAtTime(0.11, t + i * 0.075 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.075 + 0.34);
      o.connect(g);
      g.connect(out);
      o.start(t + i * 0.075);
      o.stop(t + i * 0.075 + 0.36);
    });
  }

  /** #12 Clean recording mode toggle (H) — ultra-subtle whisper fade */
  cleanModeToggle(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(760, t);
    o.frequency.exponentialRampToValueAtTime(420, t + 0.07);
    g.gain.setValueAtTime(0.045, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + 0.09);
  }
}
