import { describe, expect, it } from "vitest";
import { createKickState, extractAudioFeatures } from "../../src/audio/AudioEngine";
import { computeSolarTerminator } from "../../src/intel/solarTerminator";
import { simulateIssPosition } from "../../src/intel/issTracker";
import {
  buildSatelliteConstellation,
  kpToStormScale,
  propagateSatellite,
  simulateFlights,
} from "../../src/intel/earthLayersFeed";
import { DEFAULT_EARTH_LAYERS } from "../../src/engine/types";

describe("Audio FFT & Kick Detector", () => {
  it("extracts subBass/bass/mid/high bands and enforces 220ms kick cooldown", () => {
    const state = createKickState();
    const bins = new Uint8Array(512);
    // Strong sub-bass spike (bin 1..3 at 48000Hz / 1024 = 46.8Hz per bin)
    bins[1] = 240;
    bins[2] = 230;
    bins[3] = 200;
    bins[40] = 120; // mid ~1.8kHz
    bins[180] = 90; // high ~8.4kHz

    const f1 = extractAudioFeatures(bins, 48000, state, "synth", 1.0, 1000);
    expect(f1.subBass).toBeGreaterThan(0.7);
    expect(f1.mid).toBeGreaterThan(0.01);
    expect(f1.kick).toBeGreaterThan(0.7);
    expect(f1.spectrum.length).toBe(128);

    // Another spike 100ms later must NOT re-trigger kick
    const f2 = extractAudioFeatures(bins, 48000, state, "synth", 1.0, 1100);
    expect(f2.kick).toBeLessThan(f1.kick);

    // Reset energy briefly and spike after 300ms -> should re-trigger
    const silent = new Uint8Array(512);
    for (let i = 0; i < 6; i++) {
      extractAudioFeatures(silent, 48000, state, "synth", 1.0, 1150 + i * 30);
    }
    const f3 = extractAudioFeatures(bins, 48000, state, "synth", 1.0, 1400);
    expect(f3.kick).toBeGreaterThan(0.7);
  });
});

describe("Solar Terminator & ISS Simulation", () => {
  it("computes normalized sun vector near equator at equinox UTC noon", () => {
    const equinoxNoon = new Date(Date.UTC(2026, 2, 21, 12, 0, 0));
    const sun = computeSolarTerminator(equinoxNoon);
    const len = Math.hypot(sun.dir.x, sun.dir.y, sun.dir.z);
    expect(len).toBeCloseTo(1, 5);
    expect(Math.abs(sun.subsolarLatDeg)).toBeLessThan(3);
    expect(Math.abs(sun.subsolarLonDeg)).toBeLessThan(4);
  });

  it("propagates offline ISS position within ±52° inclination", () => {
    for (let h = 0; h < 24; h++) {
      const pos = simulateIssPosition(h * 3600 * 1000);
      expect(Math.abs(pos.lat)).toBeLessThanOrEqual(52);
      expect(pos.lon).toBeGreaterThanOrEqual(-180);
      expect(pos.lon).toBeLessThanOrEqual(180);
      expect(pos.altKm).toBeGreaterThan(380);
      expect(pos.altKm).toBeLessThan(440);
    }
  });
});

describe("Multi-Layer Earth Intelligence Feeds", () => {
  it("keeps default earth layers crisp and uncluttered", () => {
    expect(DEFAULT_EARTH_LAYERS.iss).toBe(true);
    expect(DEFAULT_EARTH_LAYERS.quakes).toBe(true);
    expect(DEFAULT_EARTH_LAYERS.hubs).toBe(true);
    expect(DEFAULT_EARTH_LAYERS.flights).toBe(false);
    expect(DEFAULT_EARTH_LAYERS.weather).toBe(false);
    expect(DEFAULT_EARTH_LAYERS.aurora).toBe(false);
    expect(DEFAULT_EARTH_LAYERS.satellites).toBe(false);
  });

  it("simulates 48 valid great-circle trunk flights with finite headings", () => {
    const flights = simulateFlights(1700000000000);
    expect(flights.length).toBe(48);
    for (const f of flights) {
      expect(Number.isFinite(f.lat)).toBe(true);
      expect(Number.isFinite(f.lon)).toBe(true);
      expect(Math.abs(f.lat)).toBeLessThanOrEqual(90);
      expect(f.headingDeg).toBeGreaterThanOrEqual(0);
      expect(f.headingDeg).toBeLessThan(360);
    }
  });

  it("propagates 180 multi-shell satellites within valid orbital bounds", () => {
    const sats = buildSatelliteConstellation();
    expect(sats.length).toBe(180);
    expect(sats.filter((s) => s.flagship).length).toBe(4);
    for (const s of sats) {
      const p = propagateSatellite(s, 1234.5);
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(90);
      expect(p.lon).toBeGreaterThanOrEqual(-180);
      expect(p.lon).toBeLessThanOrEqual(180);
      expect(p.radiusMul).toBeGreaterThan(1.05);
    }
  });

  it("maps NOAA Kp indices to geomagnetic storm scales", () => {
    expect(kpToStormScale(2.0)).toBe("G0 QUIET");
    expect(kpToStormScale(3.6)).toBe("G0 ACTIVE");
    expect(kpToStormScale(5.2)).toBe("G1 MINOR");
    expect(kpToStormScale(7.5)).toBe("G3 STRONG");
    expect(kpToStormScale(9.0)).toBe("G5 EXTREME");
  });
});
