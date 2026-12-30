import { describe, expect, it } from "vitest";
import {
  SOLAR_BODIES,
  computePlanetEphemeris,
} from "../../src/intel/solarEphemeris";

describe("Solar System J2000 Ephemeris", () => {
  it("lists Sun + 8 planets ordered strictly by AU distance", () => {
    expect(SOLAR_BODIES.length).toBe(9);
    for (let i = 1; i < SOLAR_BODIES.length; i++) {
      expect(SOLAR_BODIES[i].distanceAU).toBeGreaterThan(
        SOLAR_BODIES[i - 1].distanceAU
      );
    }
  });

  it("matches known J2000 epoch longitudes within ~2 degrees", () => {
    const j2000 = new Date(Date.UTC(2000, 0, 1, 12, 0, 0));
    const list = computePlanetEphemeris(j2000);
    const earth = list.find((p) => p.id === "earth")!;
    const mars = list.find((p) => p.id === "mars")!;
    expect(earth.lonDeg).toBeCloseTo(100.46, 0);
    // Mars mean longitude at J2000 is ~355.45 (eq of center ~ +3.6°)
    expect(mars.lonDeg > 350 || mars.lonDeg < 10).toBe(true);
  });

  it("advances Earth by ~360 degrees over one sidereal year and outputs unit vectors", () => {
    const d1 = new Date(Date.UTC(2026, 5, 1, 0, 0, 0));
    const d2 = new Date(d1.getTime() + 365.256 * 86400000);
    const e1 = computePlanetEphemeris(d1).find((p) => p.id === "earth")!;
    const e2 = computePlanetEphemeris(d2).find((p) => p.id === "earth")!;
    let diff = Math.abs(e2.lonDeg - e1.lonDeg);
    if (diff > 180) diff = 360 - diff;
    expect(diff).toBeLessThan(1.5);

    const len = Math.hypot(e1.dir.x, e1.dir.y, e1.dir.z);
    expect(len).toBeCloseTo(1, 5);
  });
});
