import type {
  AudioFeatures,
  GestureFrame,
  HoloTheme,
  PickResult,
} from "./types";
import {
  createEmptyAudioFeatures,
  createEmptyGestureFrame,
} from "./types";

export interface SignalBusCallbacks {
  onExplodeTriggered?: () => void;
  onLockTriggered?: () => void;
  onSwipe?: (dir: "left" | "right") => void;
  onPinchStart?: (x: number) => void;
  onSpinVelocity?: (speed: number) => void;
  onPickHover?: (ndcX: number, ndcY: number) => void;
  previewPick?: (ndcX: number, ndcY: number) => PickResult | null;
  onPointTargetLocked?: (item: PickResult) => void;
}

/**
 * Unified 60fps signal bus with second-order spring-damper physics.
 * Ensures zero-jitter, heavy suspended-metal inertia across gestures,
 * mouse/wheel input, and audio reactivity.
 */
export class SignalBus {
  gesture: GestureFrame = createEmptyGestureFrame();
  audio: AudioFeatures = createEmptyAudioFeatures();
  theme: HoloTheme = "cyan";

  // Spring states: explode (0..1)
  explode = 0;
  explodeVel = 0;
  targetExplode = 0;

  // Spring states: scale (0.45..2.4)
  scale = 1.0;
  scaleVel = 0;
  targetScale = 1.0;

  // Rotation with inertial glide + smooth focus-to-event target
  rotX = 0.28;
  rotY = -1.95; // start facing East Asia / Pacific
  velX = 0;
  velY = 0.06;
  private focusRotX: number | null = null;
  private focusRotY: number | null = null;

  // Live POINT hover reticle state
  hoverTarget: PickResult | null = null;
  hoverProgress = 0;
  private lastHoverTargetId: string | null = null;

  // Impulse effects for post shader & camera shake
  explodeImpulse = 0;
  cameraShake = 0;

  private lastExplodeHigh = false;
  private lastExplodeLow = true;
  private lastPinchActive = false;
  private lastSwipeMs = -10000;
  private hoverTimer = 0;
  private hoverLocked = false;
  private lastHoverPos = { x: -999, y: -999 };
  private callbacks: SignalBusCallbacks;

  constructor(callbacks: SignalBusCallbacks = {}) {
    this.callbacks = callbacks;
  }

  setCallbacks(callbacks: SignalBusCallbacks): void {
    this.callbacks = callbacks;
  }

  setTargetExplode(value: number, fromDiscreteAction = false): void {
    const clamped = Math.max(0, Math.min(1, value));
    const prev = this.targetExplode;
    this.targetExplode = clamped;
    if (fromDiscreteAction) {
      if (clamped >= 0.7 && prev < 0.7) {
        this.explodeImpulse = 1.0;
        this.cameraShake = Math.max(this.cameraShake, 0.55);
        this.callbacks.onExplodeTriggered?.();
      } else if (clamped <= 0.1 && prev > 0.1) {
        this.explodeImpulse = 0.55;
        this.callbacks.onLockTriggered?.();
      }
    }
  }

  toggleExplode(): void {
    if (this.targetExplode > 0.4) {
      this.setTargetExplode(0, true);
    } else {
      this.setTargetExplode(1, true);
    }
  }

  focusTargetRotation(rotX: number, rotY: number): void {
    this.focusRotX = Math.max(-1.1, Math.min(1.1, rotX));
    // Normalize shortest angular delta so globe never spins 300 degrees needlessly
    let diff = rotY - this.rotY;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.focusRotY = this.rotY + diff;
    this.velX = 0;
    this.velY = 0;
  }

  addRotationDelta(dx: number, dy: number): void {
    this.focusRotX = null;
    this.focusRotY = null;
    // Heavy metallic feel: blend immediate response with angular velocity impulse
    this.rotY += dx * 0.85;
    this.rotX = Math.max(-1.25, Math.min(1.25, this.rotX + dy * 0.85));
    this.velY = this.velY * 0.45 + dx * 18.0;
    this.velX = this.velX * 0.45 + dy * 14.0;
    const speed = Math.hypot(dx, dy);
    if (speed > 0.035) {
      this.callbacks.onSpinVelocity?.(Math.min(1, speed * 9));
    }
  }

  multiplyScale(factor: number): void {
    this.targetScale = Math.max(0.45, Math.min(3.2, this.targetScale * factor));
  }

  resetView(): void {
    this.targetScale = 1.0;
    this.rotX = 0.22;
    this.velX = 0;
    this.velY = 0.12;
  }

  ingestGesture(frame: GestureFrame, gestureSensitivity = 1.0): void {
    this.gesture = frame;

    // Pinch start SFX with stereo pan
    if (frame.pinchActive && !this.lastPinchActive) {
      const panX = frame.landmarks[0]?.[8]?.x ?? 0.5;
      this.callbacks.onPinchStart?.(panX * 2 - 1);
    }
    this.lastPinchActive = frame.pinchActive;

    // Pinch rotation delta
    if (
      frame.handsVisible > 0 &&
      (Math.abs(frame.rotateDelta.dx) > 0.0001 ||
        Math.abs(frame.rotateDelta.dy) > 0.0001)
    ) {
      this.addRotationDelta(
        frame.rotateDelta.dx * gestureSensitivity,
        frame.rotateDelta.dy * gestureSensitivity
      );
    }

    // Two-hand zoom
    if (
      frame.activeGesture === "TWO_HAND_ZOOM" &&
      Math.abs(frame.scaleFactorDelta - 1) > 0.001
    ) {
      this.multiplyScale(frame.scaleFactorDelta);
    }

    // Continuous palm explode / fist lock
    if (frame.handsVisible > 0) {
      if (frame.activeGesture === "FIST") {
        this.targetExplode = 0;
        if (!this.lastExplodeLow) {
          this.lastExplodeLow = true;
          this.lastExplodeHigh = false;
          this.explodeImpulse = 0.5;
          this.callbacks.onLockTriggered?.();
        }
      } else if (frame.activeGesture === "PALM") {
        this.targetExplode = Math.max(0, Math.min(1, frame.openness));
        if (this.targetExplode > 0.72 && !this.lastExplodeHigh) {
          this.lastExplodeHigh = true;
          this.lastExplodeLow = false;
          this.explodeImpulse = 1.0;
          this.cameraShake = Math.max(this.cameraShake, 0.55);
          this.callbacks.onExplodeTriggered?.();
        }
      }
    }

    // Discrete swipe module switch (900ms safety guard)
    if (
      (frame.activeGesture === "SWIPE_LEFT" ||
        frame.activeGesture === "SWIPE_RIGHT") &&
      frame.timestampMs - this.lastSwipeMs > 900
    ) {
      this.lastSwipeMs = frame.timestampMs;
      this.callbacks.onSwipe?.(
        frame.activeGesture === "SWIPE_LEFT" ? "left" : "right"
      );
    }
  }

  ingestAudio(features: AudioFeatures): void {
    this.audio = features;
    if (features.kick > 0.55) {
      this.cameraShake = Math.max(
        this.cameraShake,
        features.kick * (0.28 + features.subBass * 0.32)
      );
    }
  }

  step(dtRaw: number, autoRotate = true): void {
    const dt = Math.min(dtRaw, 0.05);

    // Second-order spring-damper for explode (crisp yet weighted)
    const expStiff = 68;
    const expDamp = 13.5;
    const expForce = (this.targetExplode - this.explode) * expStiff;
    this.explodeVel = (this.explodeVel + expForce * dt) * Math.max(0, 1 - expDamp * dt);
    this.explode = Math.max(0, Math.min(1, this.explode + this.explodeVel * dt));

    // Second-order spring-damper for scale
    const sclStiff = 54;
    const sclDamp = 12;
    const sclForce = (this.targetScale - this.scale) * sclStiff;
    this.scaleVel = (this.scaleVel + sclForce * dt) * Math.max(0, 1 - sclDamp * dt);
    this.scale = Math.max(0.45, Math.min(3.2, this.scale + this.scaleVel * dt));

    // Heavy inertial rotation glide (or smooth focus-to-event flight)
    if (this.focusRotX !== null && this.focusRotY !== null) {
      const fLerp = 1 - Math.exp(-5.8 * dt);
      this.rotX += (this.focusRotX - this.rotX) * fLerp;
      this.rotY += (this.focusRotY - this.rotY) * fLerp;
      this.velX = 0;
      this.velY = 0;
      if (
        Math.abs(this.focusRotX - this.rotX) < 0.004 &&
        Math.abs(this.focusRotY - this.rotY) < 0.004
      ) {
        this.focusRotX = null;
        this.focusRotY = null;
      }
    } else {
      this.rotY += this.velY * dt;
      this.rotX = Math.max(-1.25, Math.min(1.25, this.rotX + this.velX * dt));
      const damping = Math.exp(-3.4 * dt);
      this.velX *= damping;
      this.velY = this.velY * damping + (autoRotate && !this.gesture.pinchActive ? 0.055 * (1 - damping) : 0);
    }

    // Decay impulses
    this.explodeImpulse *= Math.exp(-5.2 * dt);
    this.cameraShake *= Math.exp(-8.5 * dt);

    // Live target-aware dwell picking for single-finger POINT gesture (0.5s lock)
    if (this.gesture.activeGesture === "POINT" && this.gesture.pointerNDC) {
      const p = this.gesture.pointerNDC;
      const ndcX = p.x * 2 - 1;
      const ndcY = -(p.y * 2 - 1);
      const hit = this.callbacks.previewPick?.(ndcX, ndcY) ?? null;
      this.hoverTarget = hit;

      if (hit) {
        if (hit.id === this.lastHoverTargetId) {
          this.hoverTimer += dt;
          this.hoverProgress = Math.min(1, this.hoverTimer / 0.5);
          if (this.hoverTimer >= 0.5 && !this.hoverLocked) {
            this.hoverLocked = true;
            this.callbacks.onPointTargetLocked?.(hit);
          }
        } else {
          this.lastHoverTargetId = hit.id;
          this.hoverTimer = 0;
          this.hoverProgress = 0;
          this.hoverLocked = false;
        }
      } else {
        this.lastHoverTargetId = null;
        this.hoverTimer = 0;
        this.hoverProgress = 0;
        this.hoverLocked = false;
      }
    } else {
      this.hoverTarget = null;
      this.hoverProgress = 0;
      this.lastHoverTargetId = null;
      this.hoverTimer = 0;
      this.hoverLocked = false;
    }

    // Track explode reset thresholds
    if (this.targetExplode < 0.12) {
      this.lastExplodeHigh = false;
      this.lastExplodeLow = true;
    } else if (this.targetExplode > 0.68) {
      this.lastExplodeLow = false;
    }
  }
}
