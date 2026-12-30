/**
 * Procedural 124 BPM cyber-electronic Web Audio engine.
 * Routes output to a supplied destination node (AnalyserNode / masterGain)
 * so the black hole and Earth spectrum ring react at full intensity offline.
 */
export class SynthBeatGenerator {
  private ctx: AudioContext;
  private outGain: GainNode;
  private noiseBuffer: AudioBuffer;
  private running = false;
  private timerId: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private readonly bpm = 124;

  // D minor cyber acid sequence (MIDI note numbers)
  private readonly bassNotes = [38, 38, 50, 38, 41, 38, 48, 38, 38, 38, 45, 38, 43, 41, 40, 38];
  private readonly arpNotes = [62, 65, 69, 74, 72, 69, 65, 64, 62, 69, 74, 77, 74, 72, 69, 65];
  private readonly padChords = [
    [50, 53, 57, 62], // Dm
    [46, 50, 53, 58], // Bb
    [48, 52, 55, 60], // C
    [45, 48, 52, 57], // Am
  ];

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.outGain = ctx.createGain();
    this.outGain.gain.value = 0.72;
    this.outGain.connect(destination);

    // Pre-generate crisp white noise buffer for hats / snares
    const len = Math.floor(ctx.sampleRate * 0.5);
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }

  private midiToHz(midi: number): number {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.stepIndex = 0;
    this.nextStepTime = this.ctx.currentTime + 0.05;
    this.timerId = window.setInterval(() => this.scheduler(), 25);
  }

  stop(): void {
    this.running = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  private scheduler(): void {
    if (!this.running) return;
    const stepDur = 60 / this.bpm / 4; // 16th note
    while (this.nextStepTime < this.ctx.currentTime + 0.12) {
      this.triggerStep(this.stepIndex, this.nextStepTime, stepDur);
      this.nextStepTime += stepDur;
      this.stepIndex = (this.stepIndex + 1) % 64;
    }
  }

  private triggerStep(step: number, time: number, stepDur: number): void {
    const barStep = step % 16;

    // 1. Sub kick on 4-on-the-floor (0, 4, 8, 12)
    if (barStep % 4 === 0) {
      this.playKick(time);
    }

    // 2. Rolling acid bassline
    const bassMidi = this.bassNotes[barStep];
    const accent = barStep === 2 || barStep === 10 || barStep === 14;
    this.playAcidBass(time, this.midiToHz(bassMidi), stepDur * 0.92, accent);

    // 3. Crisp offbeat hi-hats
    if (barStep % 2 === 0) {
      const open = barStep % 4 === 2;
      this.playHiHat(time, open ? 0.11 : 0.038, open ? 0.16 : 0.08);
    }

    // 4. Clap/snare on 4 & 12
    if (barStep === 4 || barStep === 12) {
      this.playSnare(time);
    }

    // 5. Dark minor pad every bar (16 steps)
    if (barStep === 0) {
      const chord = this.padChords[Math.floor(step / 16) % this.padChords.length];
      this.playPad(time, chord, stepDur * 16);
    }

    // 6. Climax arpeggio during second half (steps 16..63)
    if (step >= 16 && barStep % 2 === 1) {
      const arpMidi = this.arpNotes[barStep];
      this.playArp(time, this.midiToHz(arpMidi), stepDur * 1.4);
    }
  }

  private playKick(time: number): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.09);
    osc.frequency.exponentialRampToValueAtTime(28, time + 0.28);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.95, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.34);

    osc.connect(gain);
    gain.connect(this.outGain);
    osc.start(time);
    osc.stop(time + 0.36);
  }

  private playAcidBass(time: number, freq: number, dur: number, accent: boolean): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freq, time);

    filter.type = "lowpass";
    filter.Q.value = accent ? 9.5 : 5.5;
    filter.frequency.setValueAtTime(accent ? 1350 : 620, time);
    filter.frequency.exponentialRampToValueAtTime(160, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(accent ? 0.32 : 0.2, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.outGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private playHiHat(time: number, dur: number, vol: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 6800;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.outGain);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  private playSnare(time: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1850;
    filter.Q.value = 1.1;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.outGain);
    src.start(time);
    src.stop(time + 0.16);
  }

  private playPad(time: number, chord: number[], dur: number): void {
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(520, time);
    filter.frequency.linearRampToValueAtTime(980, time + dur * 0.5);
    filter.frequency.linearRampToValueAtTime(420, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.11, time + 0.35);
    gain.gain.linearRampToValueAtTime(0.08, time + dur - 0.3);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    filter.connect(gain);
    gain.connect(this.outGain);

    for (const midi of chord) {
      const osc = this.ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = this.midiToHz(midi);
      osc.detune.value = (Math.random() - 0.5) * 14;
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.05);
    }
  }

  private playArp(time: number, freq: number, dur: number): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, time);
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(freq * 1.8, time);
    filter.Q.value = 2.0;

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.12, time + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.outGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }
}
