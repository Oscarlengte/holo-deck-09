import type { GestureFrame, GestureType, Vec3 } from "../engine/types";
import { OneEuroFilter } from "./OneEuroFilter";

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.15);
}

interface PalmSample {
  x: number;
  y: number;
  t: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** Map comfortable webcam center region [0.12..0.88] -> full screen [0..1]. */
function mapPointerActiveArea(v: number): number {
  return clamp01((v - 0.12) / 0.76);
}

/**
 * Anatomically accurate 6-gesture classifier for MediaPipe 21-joint hands.
 * Fixes:
 * - PALM: uses real human PIP-vs-TIP extension & tip-to-wrist ratio (not broken tip-to-9 > 1.55).
 * - FIST: checked BEFORE PINCH so a closed fist with thumb over index never misfires PINCH.
 * - PINCH: requires non-fist hand, tracks thumb/index midpoint with deadzone & spike clamp.
 * - SWIPE: survives 1–4 frame motion-blur dropouts, requires open-hand horizontal sweep.
 * - POINT: maps active area to full screen with dedicated 2D One-Euro smoothing.
 */
export class GestureClassifier {
  private pinchLocked = false;
  private lastPinchPos: { x: number; y: number } | null = null;
  private lastPinchReleaseMs = -10000;
  private lastZoomSpan: number | null = null;

  private palmHoldStartMs: number | null = null;
  private fistHoldStartMs: number | null = null;
  private activeDiscrete: GestureType = "STANDBY";

  private palmHistory: PalmSample[] = [];
  private lastHandSeenMs = -10000;
  private lastSwipeMs = -10000;
  private lastOpenness = 0;

  private ptrFilterX = new OneEuroFilter(1.8, 0.08, 1.0);
  private ptrFilterY = new OneEuroFilter(1.8, 0.08, 1.0);

  reset(): void {
    this.pinchLocked = false;
    this.lastPinchPos = null;
    this.lastPinchReleaseMs = -10000;
    this.lastZoomSpan = null;
    this.palmHoldStartMs = null;
    this.fistHoldStartMs = null;
    this.activeDiscrete = "STANDBY";
    this.palmHistory = [];
    this.lastHandSeenMs = -10000;
    this.lastOpenness = 0;
    this.ptrFilterX.reset();
    this.ptrFilterY.reset();
  }

  classify(hands: Vec3[][], timestampMs: number): GestureFrame {
    if (hands.length === 0 || hands[0].length < 21) {
      // Keep palmHistory across brief 1–4 frame motion-blur dropouts (< 250ms)
      if (timestampMs - this.lastHandSeenMs > 250) {
        this.palmHistory = [];
      }
      this.pinchLocked = false;
      this.lastPinchPos = null;
      this.lastZoomSpan = null;
      this.palmHoldStartMs = null;
      this.fistHoldStartMs = null;
      this.activeDiscrete = "STANDBY";
      this.ptrFilterX.reset();
      this.ptrFilterY.reset();
      return {
        handsVisible: 0,
        activeGesture: "STANDBY",
        confidence: 0,
        landmarks: [],
        pinchActive: false,
        rotateDelta: { dx: 0, dy: 0 },
        scaleFactorDelta: 1,
        openness: this.lastOpenness,
        pointerNDC: null,
        timestampMs,
      };
    }

    this.lastHandSeenMs = timestampMs;
    const primary = hands[0];
    const wrist = primary[0];
    const palmCenter = primary[9];
    const palmSize = Math.max(dist(wrist, palmCenter), 0.03);

    // Per-finger PIP vs TIP extension ratios (anatomically invariant)
    const fingerPairs: Array<[number, number]> = [
      [6, 8],   // index
      [10, 12], // middle
      [14, 16], // ring
      [18, 20], // pinky
    ];
    const tipToWrist = fingerPairs.map(([, tip]) => dist(primary[tip], wrist) / palmSize);
    const pipToWrist = fingerPairs.map(([pip]) => dist(primary[pip], wrist) / palmSize);

    const extended = fingerPairs.map(
      (_, i) => tipToWrist[i] > pipToWrist[i] * 1.1 && tipToWrist[i] > 1.28
    );
    const curled = fingerPairs.map(
      (_, i) => tipToWrist[i] < pipToWrist[i] * 1.06 || tipToWrist[i] < 1.12
    );

    const extendedCount = extended.filter(Boolean).length;
    const all4Curled = curled.every(Boolean);
    const avg4TipToWrist =
      (tipToWrist[0] + tipToWrist[1] + tipToWrist[2] + tipToWrist[3]) / 4;
    const avg3OtherTips = (tipToWrist[1] + tipToWrist[2] + tipToWrist[3]) / 3;

    // Continuous openness: real fist (~0.95..1.05) -> 0.0, open palm (~1.72..1.90) -> 1.0
    const rawOpenness = clamp01((avg4TipToWrist - 1.02) / 0.7);
    this.lastOpenness = this.lastOpenness * 0.4 + rawOpenness * 0.6;

    // Track palm center (X, Y) for horizontal SWIPE detection
    this.palmHistory.push({ x: palmCenter.x, y: palmCenter.y, t: timestampMs });
    while (
      this.palmHistory.length > 0 &&
      timestampMs - this.palmHistory[0].t > 320
    ) {
      this.palmHistory.shift();
    }

    // 1. SWIPE check (open-hand horizontal wave, resilient to motion blur)
    if (
      hands.length === 1 &&
      !this.pinchLocked &&
      extendedCount >= 2 &&
      timestampMs - this.lastPinchReleaseMs > 350 &&
      timestampMs - this.lastSwipeMs > 900 &&
      this.palmHistory.length >= 2
    ) {
      const oldest = this.palmHistory[0];
      const dtSec = (timestampMs - oldest.t) / 1000;
      const dx = palmCenter.x - oldest.x;
      const dy = palmCenter.y - oldest.y;
      const vx = dtSec > 0.02 ? dx / dtSec : 0;

      if (
        dtSec >= 0.07 &&
        dtSec <= 0.32 &&
        Math.abs(vx) > 1.15 &&
        Math.abs(dx) > 0.16 &&
        Math.abs(dx) > Math.abs(dy) * 1.5
      ) {
        this.lastSwipeMs = timestampMs;
        this.palmHistory = [];
        return {
          handsVisible: hands.length,
          activeGesture: dx < 0 ? "SWIPE_LEFT" : "SWIPE_RIGHT",
          confidence: Math.min(1, Math.abs(vx) / 2.0),
          landmarks: hands,
          pinchActive: false,
          rotateDelta: { dx: 0, dy: 0 },
          scaleFactorDelta: 1,
          openness: this.lastOpenness,
          pointerNDC: null,
          timestampMs,
        };
      }
    }

    // 2. TWO_HAND_ZOOM when both hands visible
    let scaleFactorDelta = 1;
    if (hands.length >= 2 && hands[1].length >= 21) {
      const span = Math.max(dist(hands[0][0], hands[1][0]), 0.02);
      if (this.lastZoomSpan !== null) {
        const ratio = span / this.lastZoomSpan;
        if (Math.abs(ratio - 1) > 0.004) {
          scaleFactorDelta = Math.max(0.88, Math.min(1.14, ratio));
        }
      }
      this.lastZoomSpan = span;
      this.pinchLocked = false;
      this.lastPinchPos = null;
      return {
        handsVisible: hands.length,
        activeGesture: "TWO_HAND_ZOOM",
        confidence: 0.92,
        landmarks: hands,
        pinchActive: false,
        rotateDelta: { dx: 0, dy: 0 },
        scaleFactorDelta,
        openness: this.lastOpenness,
        pointerNDC: null,
        timestampMs,
      };
    } else {
      this.lastZoomSpan = null;
    }

    // 3. FIST (checked BEFORE PINCH so thumb tucked next to curled index never misfires PINCH!)
    const isFistRaw = extendedCount === 0 && all4Curled && avg4TipToWrist < 1.18;
    if (isFistRaw) {
      if (this.fistHoldStartMs === null) this.fistHoldStartMs = timestampMs;
      this.palmHoldStartMs = null;
      if (timestampMs - this.fistHoldStartMs >= 100) {
        if (this.pinchLocked) {
          this.pinchLocked = false;
          this.lastPinchPos = null;
          this.lastPinchReleaseMs = timestampMs;
        }
        this.activeDiscrete = "FIST";
        this.lastOpenness = 0;
        return {
          handsVisible: hands.length,
          activeGesture: "FIST",
          confidence: 0.95,
          landmarks: hands,
          pinchActive: false,
          rotateDelta: { dx: 0, dy: 0 },
          scaleFactorDelta: 1,
          openness: 0,
          pointerNDC: null,
          timestampMs,
        };
      }
    } else {
      this.fistHoldStartMs = null;
    }

    // 4. PINCH (OK-pinch: thumb tip #4 & index tip #8 close, hand is NOT a fist)
    const pinchDist = dist(primary[4], primary[8]) / palmSize;
    const pinchEligible =
      !all4Curled &&
      (extended[1] || extended[2] || extended[3] || avg3OtherTips > 1.18);

    if (!this.pinchLocked && pinchEligible && pinchDist < 0.38) {
      this.pinchLocked = true;
      this.lastPinchPos = {
        x: (primary[4].x + primary[8].x) * 0.5,
        y: (primary[4].y + primary[8].y) * 0.5,
      };
    } else if (this.pinchLocked && (pinchDist > 0.55 || all4Curled)) {
      this.pinchLocked = false;
      this.lastPinchPos = null;
      this.lastPinchReleaseMs = timestampMs;
    }

    if (this.pinchLocked) {
      const midX = (primary[4].x + primary[8].x) * 0.5;
      const midY = (primary[4].y + primary[8].y) * 0.5;
      let dx = 0;
      let dy = 0;
      if (this.lastPinchPos) {
        const rawDx = midX - this.lastPinchPos.x;
        const rawDy = midY - this.lastPinchPos.y;
        if (Math.abs(rawDx) > 0.002) dx = Math.max(-0.35, Math.min(0.35, rawDx * 4.4));
        if (Math.abs(rawDy) > 0.002) dy = Math.max(-0.35, Math.min(0.35, rawDy * 3.6));
      }
      this.lastPinchPos = { x: midX, y: midY };
      this.palmHoldStartMs = null;
      this.activeDiscrete = "PINCH";
      return {
        handsVisible: hands.length,
        activeGesture: "PINCH",
        confidence: Math.max(0.6, 1 - pinchDist),
        landmarks: hands,
        pinchActive: true,
        rotateDelta: { dx, dy },
        scaleFactorDelta: 1,
        openness: this.lastOpenness,
        pointerNDC: null,
        timestampMs,
      };
    }

    // 5. POINT (only index finger extended; middle/ring/pinky not extended)
    const isPoint =
      extended[0] && !extended[1] && !extended[2] && !extended[3];
    if (isPoint) {
      this.palmHoldStartMs = null;
      this.activeDiscrete = "POINT";
      const mappedX = mapPointerActiveArea(primary[8].x);
      const mappedY = mapPointerActiveArea(primary[8].y);
      const smoothX = this.ptrFilterX.filter(mappedX, timestampMs);
      const smoothY = this.ptrFilterY.filter(mappedY, timestampMs);
      return {
        handsVisible: hands.length,
        activeGesture: "POINT",
        confidence: 0.92,
        landmarks: hands,
        pinchActive: false,
        rotateDelta: { dx: 0, dy: 0 },
        scaleFactorDelta: 1,
        openness: this.lastOpenness,
        pointerNDC: { x: smoothX, y: smoothY },
        timestampMs,
      };
    }

    // 6. PALM (4 fingers extended & open palm ratio > 1.48 held >= 120ms)
    const isPalmRaw = extendedCount >= 4 && avg4TipToWrist > 1.48;
    if (isPalmRaw) {
      if (this.palmHoldStartMs === null) this.palmHoldStartMs = timestampMs;
      if (timestampMs - this.palmHoldStartMs >= 120) {
        this.activeDiscrete = "PALM";
        return {
          handsVisible: hands.length,
          activeGesture: "PALM",
          confidence: Math.min(1, avg4TipToWrist / 1.85),
          landmarks: hands,
          pinchActive: false,
          rotateDelta: { dx: 0, dy: 0 },
          scaleFactorDelta: 1,
          openness: Math.max(0.55, this.lastOpenness),
          pointerNDC: null,
          timestampMs,
        };
      }
    } else {
      this.palmHoldStartMs = null;
      if (this.activeDiscrete === "PALM" && (extendedCount < 3 || avg4TipToWrist < 1.32)) {
        this.activeDiscrete = "STANDBY";
      }
    }

    if (this.activeDiscrete === "PALM" && extendedCount >= 3 && avg4TipToWrist >= 1.32) {
      return {
        handsVisible: hands.length,
        activeGesture: "PALM",
        confidence: 0.78,
        landmarks: hands,
        pinchActive: false,
        rotateDelta: { dx: 0, dy: 0 },
        scaleFactorDelta: 1,
        openness: this.lastOpenness,
        pointerNDC: null,
        timestampMs,
      };
    }

    this.activeDiscrete = "STANDBY";
    return {
      handsVisible: hands.length,
      activeGesture: "STANDBY",
      confidence: 0.5,
      landmarks: hands,
      pinchActive: false,
      rotateDelta: { dx: 0, dy: 0 },
      scaleFactorDelta: 1,
      openness: this.lastOpenness,
      pointerNDC: null,
      timestampMs,
    };
  }
}
