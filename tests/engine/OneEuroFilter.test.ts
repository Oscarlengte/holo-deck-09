import { describe, expect, it } from "vitest";
import { OneEuroFilter, HandLandmarkFilter } from "../../src/vision/OneEuroFilter";

describe("OneEuroFilter", () => {
  it("suppresses high-frequency jitter around a stationary target", () => {
    const filter = new OneEuroFilter(1.4, 0.04, 1.0);
    const rawValues: number[] = [];
    const filteredValues: number[] = [];

    for (let i = 0; i < 60; i++) {
      const t = i * 16.67;
      const noise = (i % 2 === 0 ? 1 : -1) * 0.04;
      const raw = 0.5 + noise;
      rawValues.push(raw);
      filteredValues.push(filter.filter(raw, t));
    }

    const std = (arr: number[]) => {
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      return Math.sqrt(
        arr.reduce((acc, v) => acc + (v - mean) ** 2, 0) / arr.length
      );
    };

    const rawStd = std(rawValues.slice(15));
    const filteredStd = std(filteredValues.slice(15));
    expect(filteredStd).toBeLessThan(rawStd * 0.45);
  });

  it("tracks fast step movement rapidly without lag", () => {
    const filter = new OneEuroFilter(1.4, 0.04, 1.0);
    for (let i = 0; i < 10; i++) {
      filter.filter(0.1, i * 16.67);
    }
    let val = 0.1;
    for (let i = 10; i < 22; i++) {
      val = filter.filter(0.9, i * 16.67);
    }
    expect(val).toBeGreaterThan(0.75);
  });

  it("resets cleanly when a hand disappears and re-enters", () => {
    const handFilter = new HandLandmarkFilter(2);
    const handA = Array.from({ length: 21 }, () => ({ x: 0.2, y: 0.2, z: 0 }));
    handFilter.filterHands([handA], 0);
    handFilter.filterHands([], 16); // disappears
    const handB = Array.from({ length: 21 }, () => ({ x: 0.8, y: 0.8, z: 0 }));
    const out = handFilter.filterHands([handB], 32);
    expect(out[0][0].x).toBeCloseTo(0.8, 5);
  });
});
