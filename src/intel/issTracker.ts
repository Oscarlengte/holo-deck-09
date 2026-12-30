import type { IssTelemetry } from "../engine/types";

const ISS_API_URL = "https://api.wheretheiss.at/v1/satellites/25544";
const ORBIT_PERIOD_SEC = 5560; // ~92.6 minutes
const INCLINATION_DEG = 51.64;

/**
 * Pure deterministic offline ISS 51.6° inclination orbital propagation.
 */
export function simulateIssPosition(timeMs: number): {
  lat: number;
  lon: number;
  altKm: number;
  velKmh: number;
} {
  const tSec = timeMs / 1000;
  const meanMotion = (2 * Math.PI) / ORBIT_PERIOD_SEC;
  const phase = tSec * meanMotion;
  const latRad = Math.asin(
    Math.sin((INCLINATION_DEG * Math.PI) / 180) * Math.sin(phase)
  );
  const ascNodeLon = Math.atan2(
    Math.cos((INCLINATION_DEG * Math.PI) / 180) * Math.sin(phase),
    Math.cos(phase)
  );
  // Subtract Earth rotation (~15.04 deg/hr)
  const earthRotRad = (tSec * 2 * Math.PI) / 86164;
  let lonDeg = ((ascNodeLon - earthRotRad) * 180) / Math.PI;
  while (lonDeg > 180) lonDeg -= 360;
  while (lonDeg < -180) lonDeg += 360;

  const altKm = 408 + Math.sin(phase * 1.1) * 12;
  const velKmh = 27580 + Math.cos(phase) * 90;
  return {
    lat: (latRad * 180) / Math.PI,
    lon: lonDeg,
    altKm,
    velKmh,
  };
}

export class IssTracker {
  private mode: "live" | "sim" = "sim";
  private livePos: { lat: number; lon: number; altKm: number; velKmh: number; ts: number } | null = null;
  private pollTimer: number | null = null;
  private onUpdate?: (tel: IssTelemetry) => void;

  start(onUpdate?: (tel: IssTelemetry) => void): void {
    this.onUpdate = onUpdate;
    this.poll();
    this.pollTimer = window.setInterval(() => this.poll(), 5000);
  }

  stop(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async poll(): Promise<void> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(ISS_API_URL, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (
        typeof data.latitude === "number" &&
        typeof data.longitude === "number"
      ) {
        this.livePos = {
          lat: data.latitude,
          lon: data.longitude,
          altKm: typeof data.altitude === "number" ? data.altitude : 408,
          velKmh: typeof data.velocity === "number" ? data.velocity : 27600,
          ts: Date.now(),
        };
        this.mode = "live";
        this.onUpdate?.(this.getTelemetry(Date.now()));
      }
    } catch {
      this.mode = "sim";
    } finally {
      clearTimeout(timeout);
    }
  }

  getTelemetry(nowMs = Date.now()): IssTelemetry {
    const useLive = this.mode === "live" && this.livePos && nowMs - this.livePos.ts < 30000;
    const base = useLive ? this.livePos! : simulateIssPosition(nowMs);
    const trail: Array<{ lat: number; lon: number; altKm: number }> = [];

    // Ground track arc spanning -35 min to +20 min relative to current position
    const anchor = simulateIssPosition(nowMs);
    const latOffset = base.lat - anchor.lat;
    const lonOffset = base.lon - anchor.lon;
    for (let i = -28; i <= 14; i++) {
      const sample = simulateIssPosition(nowMs + i * 70000);
      let lon = sample.lon + lonOffset;
      while (lon > 180) lon -= 360;
      while (lon < -180) lon += 360;
      const lat = Math.max(-85, Math.min(85, sample.lat + latOffset * Math.exp(-Math.abs(i) * 0.08)));
      trail.push({ lat, lon, altKm: sample.altKm });
    }

    return {
      mode: useLive ? "live" : "sim",
      lat: base.lat,
      lon: base.lon,
      altKm: base.altKm,
      velKmh: base.velKmh,
      timestamp: nowMs,
      trail,
    };
  }
}
