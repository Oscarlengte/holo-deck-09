import { describe, expect, it } from "vitest";
import { GestureClassifier } from "../../src/vision/GestureClassifier";
import type { Vec3 } from "../../src/engine/types";

/**
 * Builds an anatomically realistic 21-joint MediaPipe hand (palmSize = dist(0,9) = 0.10).
 * Real human proportions:
 * - Extended finger: PIP ~ 1.38 * palmSize, TIP ~ 1.78 * palmSize (tip/pip ~ 1.29)
 * - Curled finger:   PIP ~ 1.15 * palmSize, TIP ~ 0.92 * palmSize (tip/pip ~ 0.80)
 */
function buildPose(
  opts: {
    cx?: number;
    cy?: number;
    index?: boolean;
    middle?: boolean;
    ring?: boolean;
    pinky?: boolean;
    thumbTip?: [number, number];
  } = {}
): Vec3[] {
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.5;
  const pts: Vec3[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));

  pts[0] = { x: cx, y: cy + 0.1, z: 0 }; // wrist
  pts[9] = { x: cx, y: cy, z: 0 }; // middle MCP (palmSize = 0.10)

  const setFinger = (
    mcpIdx: number,
    bx: number,
    ext: boolean,
    lenMul: number
  ) => {
    pts[mcpIdx] = { x: cx + bx, y: cy, z: 0 };
    if (ext) {
      pts[mcpIdx + 1] = { x: cx + bx * 1.1, y: cy - 0.038 * lenMul, z: 0 }; // PIP (~1.38*p)
      pts[mcpIdx + 2] = { x: cx + bx * 1.15, y: cy - 0.062 * lenMul, z: 0 }; // DIP
      pts[mcpIdx + 3] = { x: cx + bx * 1.2, y: cy - 0.082 * lenMul, z: 0 }; // TIP (~1.82*p)
    } else {
      pts[mcpIdx + 1] = { x: cx + bx, y: cy - 0.015, z: 0 }; // PIP (~1.15*p)
      pts[mcpIdx + 2] = { x: cx + bx * 0.9, y: cy + 0.006, z: 0 }; // DIP
      pts[mcpIdx + 3] = { x: cx + bx * 0.85, y: cy + 0.014, z: 0 }; // TIP (~0.92*p)
    }
  };

  setFinger(5, -0.04, opts.index ?? true, 1.0);
  setFinger(9, -0.01, opts.middle ?? true, 1.08);
  setFinger(13, 0.02, opts.ring ?? true, 1.0);
  setFinger(17, 0.05, opts.pinky ?? true, 0.88);

  const [tx, ty] = opts.thumbTip ?? [cx - 0.1, cy - 0.02];
  pts[1] = { x: cx - 0.04, y: cy + 0.06, z: 0 };
  pts[2] = { x: cx - 0.06, y: cy + 0.02, z: 0 };
  pts[3] = { x: cx - 0.08, y: cy, z: 0 };
  pts[4] = { x: tx, y: ty, z: 0 };
  return pts;
}

describe("Anatomical GestureClassifier", () => {
  it("triggers PALM with openness > 0.85 for a real human open hand", () => {
    const gc = new GestureClassifier();
    const open = buildPose({
      index: true,
      middle: true,
      ring: true,
      pinky: true,
    });
    expect(gc.classify([open], 0).activeGesture).toBe("STANDBY");
    expect(gc.classify([open], 80).activeGesture).toBe("STANDBY");
    const locked = gc.classify([open], 140);
    expect(locked.activeGesture).toBe("PALM");
    expect(locked.openness).toBeGreaterThan(0.85);
  });

  it("triggers FIST (never PINCH) even when thumb rests tightly against curled index", () => {
    const gc = new GestureClassifier();
    const fist = buildPose({
      index: false,
      middle: false,
      ring: false,
      pinky: false,
      // Thumb tip overlaps index tip (dist < 0.15 * palmSize)
      thumbTip: [0.5 - 0.032, 0.5 + 0.012],
    });
    expect(gc.classify([fist], 0).activeGesture).toBe("STANDBY");
    const locked = gc.classify([fist], 120);
    expect(locked.activeGesture).toBe("FIST");
    expect(locked.pinchActive).toBe(false);
    expect(locked.openness).toBe(0);
  });

  it("triggers OK-PINCH with hysteresis when non-fist hand pinches thumb & index", () => {
    const gc = new GestureClassifier();
    const pinch = buildPose({
      index: false,
      middle: true,
      ring: true,
      pinky: true,
      // Close to curled index tip (~0.5 - 0.034, 0.5 + 0.014)
      thumbTip: [0.5 - 0.025, 0.5 + 0.01],
    });
    const f1 = gc.classify([pinch], 0);
    expect(f1.activeGesture).toBe("PINCH");
    expect(f1.pinchActive).toBe(true);

    // Move thumb into hysteresis band (~0.45 * palmSize) — stays PINCH
    const band = buildPose({
      index: false,
      middle: true,
      ring: true,
      pinky: true,
      thumbTip: [0.5 - 0.078, 0.5 + 0.014],
    });
    expect(gc.classify([band], 40).pinchActive).toBe(true);

    // Release well past 0.55 * palmSize
    const release = buildPose({
      index: false,
      middle: true,
      ring: true,
      pinky: true,
      thumbTip: [0.5 - 0.12, 0.5 + 0.014],
    });
    expect(gc.classify([release], 80).pinchActive).toBe(false);
  });

  it("detects open-hand horizontal SWIPE across brief motion-blur dropouts and ignores fist/vertical waves", () => {
    const gc = new GestureClassifier();
    // Open hand horizontal sweep left with a 1-frame empty dropout in the middle
    gc.classify([buildPose({ cx: 0.72, cy: 0.5 })], 1000);
    gc.classify([], 1040); // brief motion blur dropout (< 250ms)
    const swipe = gc.classify([buildPose({ cx: 0.45, cy: 0.5 })], 1140);
    expect(swipe.activeGesture).toBe("SWIPE_LEFT");

    // Second swipe inside 900ms cooldown must be blocked
    gc.classify([buildPose({ cx: 0.4, cy: 0.5 })], 1400);
    expect(gc.classify([buildPose({ cx: 0.7, cy: 0.5 })], 1520).activeGesture).not.toBe("SWIPE_RIGHT");

    // Fresh classifier: vertical wave must NOT trigger swipe
    const gcVert = new GestureClassifier();
    gcVert.classify([buildPose({ cx: 0.5, cy: 0.75 })], 0);
    expect(gcVert.classify([buildPose({ cx: 0.5, cy: 0.3 })], 140).activeGesture).not.toBe("SWIPE_LEFT");

    // Fresh classifier: closed fist wave must NOT trigger swipe
    const gcFist = new GestureClassifier();
    gcFist.classify([buildPose({ cx: 0.75, cy: 0.5, index: false, middle: false, ring: false, pinky: false })], 0);
    expect(gcFist.classify([buildPose({ cx: 0.35, cy: 0.5, index: false, middle: false, ring: false, pinky: false })], 140).activeGesture).not.toBe("SWIPE_LEFT");
  });

  it("detects POINT when only index finger is extended and maps active area to full screen", () => {
    const gc = new GestureClassifier();
    const point = buildPose({
      cx: 0.5,
      cy: 0.5,
      index: true,
      middle: false,
      ring: false,
      pinky: false,
    });
    const f = gc.classify([point], 0);
    expect(f.activeGesture).toBe("POINT");
    expect(f.pointerNDC).not.toBeNull();
    expect(f.pointerNDC!.x).toBeGreaterThan(0.35);
    expect(f.pointerNDC!.x).toBeLessThan(0.65);
  });

  it("detects TWO_HAND_ZOOM wrist span ratio", () => {
    const gc = new GestureClassifier();
    gc.classify([buildPose({ cx: 0.35 }), buildPose({ cx: 0.65 })], 0);
    const zoomed = gc.classify([buildPose({ cx: 0.25 }), buildPose({ cx: 0.75 })], 32);
    expect(zoomed.activeGesture).toBe("TWO_HAND_ZOOM");
    expect(zoomed.scaleFactorDelta).toBeGreaterThan(1.05);
  });
});
