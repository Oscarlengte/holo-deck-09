import { describe, expect, it, vi } from "vitest";
import { SignalBus } from "../../src/engine/SignalBus";
import { IssTracker } from "../../src/intel/issTracker";
import { createEmptyGestureFrame } from "../../src/engine/types";

describe("SignalBus stability & IssTracker offline telemetry", () => {
  it("does not spam pinchGrab SFX on sustained pinch frames", () => {
    const onPinchStart = vi.fn();
    const bus = new SignalBus({ onPinchStart });

    const f1 = { ...createEmptyGestureFrame(100), handsVisible: 1, activeGesture: "PINCH" as const, pinchActive: true };
    const f2 = { ...createEmptyGestureFrame(116), handsVisible: 1, activeGesture: "PINCH" as const, pinchActive: true };
    const f3 = { ...createEmptyGestureFrame(132), handsVisible: 1, activeGesture: "PINCH" as const, pinchActive: true };
    const f4 = { ...createEmptyGestureFrame(148), handsVisible: 1, activeGesture: "STANDBY" as const, pinchActive: false };
    const f5 = { ...createEmptyGestureFrame(164), handsVisible: 1, activeGesture: "PINCH" as const, pinchActive: true };

    bus.ingestGesture(f1);
    bus.ingestGesture(f2);
    bus.ingestGesture(f3);
    expect(onPinchStart).toHaveBeenCalledTimes(1);

    bus.ingestGesture(f4);
    bus.ingestGesture(f5);
    expect(onPinchStart).toHaveBeenCalledTimes(2);
  });

  it("enforces 900ms swipe cooldown in SignalBus", () => {
    const onSwipe = vi.fn();
    const bus = new SignalBus({ onSwipe });

    bus.ingestGesture({ ...createEmptyGestureFrame(1000), handsVisible: 1, activeGesture: "SWIPE_LEFT" });
    bus.ingestGesture({ ...createEmptyGestureFrame(1300), handsVisible: 1, activeGesture: "SWIPE_RIGHT" });
    bus.ingestGesture({ ...createEmptyGestureFrame(2000), handsVisible: 1, activeGesture: "SWIPE_RIGHT" });

    expect(onSwipe).toHaveBeenCalledTimes(2);
    expect(onSwipe).toHaveBeenNthCalledWith(1, "left");
    expect(onSwipe).toHaveBeenNthCalledWith(2, "right");
  });

  it("produces continuous offline ISS telemetry with ground trail", () => {
    const tracker = new IssTracker();
    const t1 = tracker.getTelemetry(1_700_000_000_000);
    const t2 = tracker.getTelemetry(1_700_000_060_000);

    expect(t1.mode).toBe("sim");
    expect(t1.trail.length).toBeGreaterThan(20);
    expect(t1.altKm).toBeGreaterThan(380);
    expect(Math.abs(t2.lon - t1.lon) + Math.abs(t2.lat - t1.lat)).toBeGreaterThan(0.1);
  });
});
