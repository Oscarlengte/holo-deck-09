import type { AudioFeatures, AudioSourceType } from "../engine/types";
import { createEmptyAudioFeatures } from "../engine/types";
import { SynthBeatGenerator } from "./SynthBeatGenerator";
import { SpatialSFX } from "./SpatialSFX";

export interface KickDetectorState {
  avgBassEnergy: number;
  lastKickMs: number;
  kickImpulse: number;
}

export function createKickState(): KickDetectorState {
  return {
    avgBassEnergy: 0.05,
    lastKickMs: -10000,
    kickImpulse: 0,
  };
}

/**
 * Pure FFT band extractor + dynamic sliding-average kick transient detector.
 * Shared across Web Audio AnalyserNode and unit tests.
 */
export function extractAudioFeatures(
  freqBins: Uint8Array,
  sampleRate: number,
  state: KickDetectorState,
  source: AudioSourceType,
  sensitivity: number,
  nowMs: number,
  prevSpectrum?: Float32Array
): AudioFeatures {
  const n = freqBins.length; // 512 for fftSize=1024
  const binHz = sampleRate / (n * 2);

  const avgBand = (loHz: number, hiHz: number): number => {
    const i0 = Math.max(1, Math.floor(loHz / binHz));
    const i1 = Math.min(n - 1, Math.ceil(hiHz / binHz));
    if (i1 < i0) return 0;
    let sum = 0;
    for (let i = i0; i <= i1; i++) {
      sum += freqBins[i];
    }
    return Math.min(1, (sum / ((i1 - i0 + 1) * 255)) * sensitivity);
  };

  const subBass = avgBand(20, 85);
  const bass = avgBand(85, 220);
  const mid = avgBand(220, 2000);
  const high = avgBand(2000, 16000);

  // Sliding average kick detection with 220ms minimum cooldown
  const bassEnergy = subBass * 0.65 + bass * 0.35;
  const threshold = Math.max(0.24, state.avgBassEnergy * 1.38 + 0.08);
  if (bassEnergy > threshold && nowMs - state.lastKickMs >= 220) {
    state.lastKickMs = nowMs;
    state.kickImpulse = Math.min(1, 0.72 + (bassEnergy - threshold) * 1.8);
  } else {
    state.kickImpulse *= 0.86;
  }
  state.avgBassEnergy = state.avgBassEnergy * 0.92 + bassEnergy * 0.08;

  // 128-bin smoothed logarithmic-ish spectrum
  const spectrum = prevSpectrum ?? new Float32Array(128);
  const maxBin = Math.min(n - 1, Math.floor(14000 / binHz));
  for (let i = 0; i < 128; i++) {
    const t = i / 127;
    const binIdx = Math.min(maxBin, Math.floor(Math.pow(t, 1.8) * maxBin));
    const raw = Math.min(1, (freqBins[binIdx] / 255) * sensitivity);
    spectrum[i] = spectrum[i] * 0.45 + raw * 0.55;
  }

  return {
    source,
    subBass,
    bass,
    mid,
    high,
    kick: state.kickImpulse,
    spectrum,
  };
}

interface WasapiPayload {
  sub_bass: number;
  bass: number;
  mid: number;
  high: number;
  kick: number;
  spectrum: number[];
  device?: string;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserConnectedToMaster = false;
  private activeObjectUrl: string | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> = new Uint8Array(512);
  private spectrumBuf = new Float32Array(128);
  private kickState = createKickState();

  private synth: SynthBeatGenerator | null = null;
  private mediaEl: HTMLAudioElement | null = null;
  private mediaSrc: MediaElementAudioSourceNode | null = null;
  private micStream: MediaStream | null = null;
  private micSrc: MediaStreamAudioSourceNode | null = null;

  private source: AudioSourceType = "idle";
  private masterVolume = 0.78;
  private sensitivity = 1.15;
  private trackName = "";

  // Tauri WASAPI Loopback bridge
  private wasapiUnlisten: (() => void) | null = null;
  private wasapiFeatures: AudioFeatures | null = null;
  private wasapiDevice = "";
  private lastWasapiMs = 0;
  private onStatusChange?: (info: {
    source: AudioSourceType;
    wasapiActive: boolean;
    wasapiDevice: string;
    trackName: string;
    isPlaying: boolean;
  }) => void;

  readonly sfx = new SpatialSFX();

  setStatusListener(
    cb: (info: {
      source: AudioSourceType;
      wasapiActive: boolean;
      wasapiDevice: string;
      trackName: string;
      isPlaying: boolean;
    }) => void
  ): void {
    this.onStatusChange = cb;
  }

  private isTauri(): boolean {
    return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  }

  ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.78;
      this.freqBuf = new Uint8Array(this.analyser.frequencyBinCount);

      this.masterGain.connect(this.ctx.destination);
      this.sfx.attachContext(this.ctx, this.masterGain);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.masterVolume,
        this.ctx.currentTime,
        0.03
      );
    }
    if (this.mediaEl) {
      this.mediaEl.volume = 1;
    }
  }

  setSensitivity(sens: number): void {
    this.sensitivity = Math.max(0.3, Math.min(2.5, sens));
  }

  private emitStatus(): void {
    const isPlaying =
      this.source === "synth"
        ? (this.synth?.isRunning() ?? false)
        : this.source === "local"
          ? Boolean(this.mediaEl && !this.mediaEl.paused)
          : this.source === "wasapi" || this.source === "mic";
    this.onStatusChange?.({
      source: this.source,
      wasapiActive: this.source === "wasapi" && this.wasapiUnlisten !== null,
      wasapiDevice: this.wasapiDevice,
      trackName: this.trackName,
      isPlaying,
    });
  }

  async initWasapiIfAvailable(): Promise<boolean> {
    if (!this.isTauri()) return false;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const { listen } = await import("@tauri-apps/api/event");
      if (this.wasapiUnlisten) {
        this.wasapiUnlisten();
        this.wasapiUnlisten = null;
      }
      const status = await invoke<{ running: boolean; device: string }>(
        "start_wasapi_loopback"
      );
      this.wasapiDevice = status.device || "System Default Output";
      this.wasapiUnlisten = await listen<WasapiPayload>(
        "wasapi-audio-frame",
        (ev) => {
          const p = ev.payload;
          this.lastWasapiMs = performance.now();
          for (let i = 0; i < 128; i++) {
            const val = (p.spectrum?.[i] ?? 0) * this.sensitivity;
            this.spectrumBuf[i] = this.spectrumBuf[i] * 0.4 + Math.min(1, val) * 0.6;
          }
          this.wasapiFeatures = {
            source: "wasapi",
            subBass: Math.min(1, p.sub_bass * this.sensitivity),
            bass: Math.min(1, p.bass * this.sensitivity),
            mid: Math.min(1, p.mid * this.sensitivity),
            high: Math.min(1, p.high * this.sensitivity),
            kick: Math.min(1, p.kick * Math.min(1.5, this.sensitivity)),
            spectrum: this.spectrumBuf,
          };
        }
      );
      if (status.running) {
        this.stopActiveWebSources();
        this.source = "wasapi";
        this.trackName = this.wasapiDevice;
        this.emitStatus();
        return true;
      }
    } catch {
      // WASAPI unavailable (browser preview or headless host)
    }
    return false;
  }

  private connectAnalyserToMaster(): void {
    if (this.analyser && this.masterGain && !this.analyserConnectedToMaster) {
      this.analyser.connect(this.masterGain);
      this.analyserConnectedToMaster = true;
    }
  }

  private disconnectAnalyserFromMaster(): void {
    if (this.analyser && this.masterGain && this.analyserConnectedToMaster) {
      try {
        this.analyser.disconnect(this.masterGain);
      } catch {
        // ignore
      }
      this.analyserConnectedToMaster = false;
    }
  }

  private stopActiveWebSources(): void {
    if (this.synth) {
      this.synth.stop();
    }
    if (this.mediaEl) {
      this.mediaEl.pause();
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.micSrc) {
      this.micSrc.disconnect();
      this.micSrc = null;
    }
  }

  startSynth(): void {
    const ctx = this.ensureContext();
    this.stopActiveWebSources();
    this.connectAnalyserToMaster();
    if (!this.synth && this.analyser) {
      this.synth = new SynthBeatGenerator(ctx, this.analyser);
    }
    this.synth?.start();
    this.source = "synth";
    this.trackName = "CYBER ENGINE 124 BPM";
    this.emitStatus();
  }

  async loadLocalFile(file: File): Promise<void> {
    const ctx = this.ensureContext();
    this.stopActiveWebSources();
    this.connectAnalyserToMaster();
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    const url = URL.createObjectURL(file);
    this.activeObjectUrl = url;
    if (!this.mediaEl) {
      this.mediaEl = new Audio();
      this.mediaEl.loop = true;
      this.mediaEl.crossOrigin = "anonymous";
    }
    this.mediaEl.src = url;
    if (!this.mediaSrc && this.analyser) {
      this.mediaSrc = ctx.createMediaElementSource(this.mediaEl);
      this.mediaSrc.connect(this.analyser);
    }
    await this.mediaEl.play();
    this.source = "local";
    this.trackName = file.name.replace(/\.[^.]+$/, "");
    this.emitStatus();
  }

  async startMic(): Promise<boolean> {
    try {
      const ctx = this.ensureContext();
      this.stopActiveWebSources();
      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.micSrc = ctx.createMediaStreamSource(this.micStream);
      if (this.analyser) {
        // Connect mic to analyser ONLY (no speaker feedback)
        this.disconnectAnalyserFromMaster();
        this.micSrc.connect(this.analyser);
      }
      this.source = "mic";
      this.trackName = "MICROPHONE LIVE";
      this.emitStatus();
      return true;
    } catch {
      return false;
    }
  }

  togglePlayback(): void {
    if (this.source === "synth") {
      if (this.synth?.isRunning()) {
        this.synth.stop();
      } else {
        this.ensureContext();
        this.connectAnalyserToMaster();
        this.synth?.start();
      }
      this.emitStatus();
    } else if (this.source === "local" && this.mediaEl) {
      if (this.mediaEl.paused) {
        this.ensureContext();
        this.connectAnalyserToMaster();
        this.mediaEl.play().catch(() => {});
      } else {
        this.mediaEl.pause();
      }
      this.emitStatus();
    } else if (this.source === "wasapi") {
      // Pause/stop WASAPI listener cleanly when user presses pause
      if (this.wasapiUnlisten) {
        this.wasapiUnlisten();
        this.wasapiUnlisten = null;
      }
      if (this.isTauri()) {
        import("@tauri-apps/api/core")
          .then(({ invoke }) => invoke("stop_wasapi_loopback"))
          .catch(() => {});
      }
      this.source = "idle";
      this.trackName = "";
      this.emitStatus();
    } else if (this.source === "idle") {
      this.startSynth();
    }
  }

  async switchSource(target: AudioSourceType): Promise<void> {
    if (target === "wasapi") {
      const ok = await this.initWasapiIfAvailable();
      if (!ok) {
        this.startSynth();
      }
      return;
    }
    if (target === "synth") {
      this.startSynth();
      return;
    }
    if (target === "mic") {
      await this.startMic();
      return;
    }
    if (target === "idle") {
      this.stopActiveWebSources();
      this.source = "idle";
      this.trackName = "";
      this.emitStatus();
    }
  }

  sample(nowMs: number): AudioFeatures {
    // WASAPI live feed
    if (this.source === "wasapi" && this.wasapiFeatures) {
      if (nowMs - this.lastWasapiMs < 1500) {
        return this.wasapiFeatures;
      }
    }

    // Web Audio AnalyserNode feed (synth / local / mic)
    if (
      this.analyser &&
      this.ctx &&
      (this.source === "synth" || this.source === "local" || this.source === "mic")
    ) {
      this.analyser.getByteFrequencyData(this.freqBuf);
      return extractAudioFeatures(
        this.freqBuf,
        this.ctx.sampleRate,
        this.kickState,
        this.source,
        this.sensitivity,
        nowMs,
        this.spectrumBuf
      );
    }

    // Gentle idle decay
    for (let i = 0; i < 128; i++) {
      this.spectrumBuf[i] *= 0.9;
    }
    return {
      ...createEmptyAudioFeatures(this.source),
      spectrum: this.spectrumBuf,
    };
  }

  dispose(): void {
    this.stopActiveWebSources();
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    if (this.wasapiUnlisten) {
      this.wasapiUnlisten();
      this.wasapiUnlisten = null;
    }
    if (this.isTauri()) {
      import("@tauri-apps/api/core")
        .then(({ invoke }) => invoke("stop_wasapi_loopback"))
        .catch(() => {});
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
