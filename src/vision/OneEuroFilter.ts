import type { Vec3 } from "../engine/types";

class LowPassFilter {
  private y: number | null = null;
  private s: number | null = null;

  filterWithAlpha(value: number, alpha: number): number {
    if (this.y === null || this.s === null) {
      this.s = value;
    } else {
      this.s = alpha * value + (1 - alpha) * this.s;
    }
    this.y = value;
    return this.s;
  }

  hasLastRawValue(): boolean {
    return this.y !== null;
  }

  lastRawValue(): number {
    return this.y ?? 0;
  }

  reset(): void {
    this.y = null;
    this.s = null;
  }
}

function smoothingFactor(te: number, cutoff: number): number {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

/**
 * Speed-adaptive One-Euro Filter (Casiez et al. 2012).
 * Default parameters match HOLO-DECK 09 spec: minCutoff=1.4, beta=0.04, dCutoff=1.0.
 */
export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private x = new LowPassFilter();
  private dx = new LowPassFilter();
  private lastTimestampMs: number | null = null;

  constructor(minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  filter(value: number, timestampMs: number): number {
    if (this.lastTimestampMs === null) {
      this.lastTimestampMs = timestampMs;
      this.dx.filterWithAlpha(0, 1);
      return this.x.filterWithAlpha(value, 1);
    }

    const te = Math.max((timestampMs - this.lastTimestampMs) / 1000, 1e-4);
    this.lastTimestampMs = timestampMs;

    const dxVal = this.x.hasLastRawValue()
      ? (value - this.x.lastRawValue()) / te
      : 0;
    const edx = this.dx.filterWithAlpha(
      dxVal,
      smoothingFactor(te, this.dCutoff)
    );
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.x.filterWithAlpha(value, smoothingFactor(te, cutoff));
  }

  reset(): void {
    this.x.reset();
    this.dx.reset();
    this.lastTimestampMs = null;
  }
}

export class OneEuroFilter3D {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;
  private fz: OneEuroFilter;

  constructor(minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fz = new OneEuroFilter(minCutoff, beta, dCutoff);
  }

  filter(p: Vec3, timestampMs: number): Vec3 {
    return {
      x: this.fx.filter(p.x, timestampMs),
      y: this.fy.filter(p.y, timestampMs),
      z: this.fz.filter(p.z, timestampMs),
    };
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}

/**
 * Filters up to 2 hands × 21 MediaPipe landmarks independently.
 * Resets cleanly when a hand disappears and re-enters the frame.
 */
export class HandLandmarkFilter {
  private hands: OneEuroFilter3D[][] = [];
  private maxHands: number;
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;

  constructor(maxHands = 2, minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
    this.maxHands = maxHands;
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    for (let h = 0; h < maxHands; h++) {
      const joints: OneEuroFilter3D[] = [];
      for (let i = 0; i < 21; i++) {
        joints.push(new OneEuroFilter3D(minCutoff, beta, dCutoff));
      }
      this.hands.push(joints);
    }
  }

  filterHands(rawHands: Vec3[][], timestampMs: number): Vec3[][] {
    const out: Vec3[][] = [];
    for (let h = 0; h < this.maxHands; h++) {
      const raw = rawHands[h];
      if (!raw || raw.length < 21) {
        for (let i = 0; i < 21; i++) {
          this.hands[h][i].reset();
        }
        continue;
      }
      const filtered: Vec3[] = [];
      for (let i = 0; i < 21; i++) {
        filtered.push(this.hands[h][i].filter(raw[i], timestampMs));
      }
      out.push(filtered);
    }
    return out;
  }

  reset(): void {
    for (let h = 0; h < this.maxHands; h++) {
      for (let i = 0; i < 21; i++) {
        this.hands[h][i].reset();
      }
    }
  }
}
