import type { QuakeEvent } from "../engine/types";

const USGS_URL =
  "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson";

/** Curated Ring-of-Fire offline simulation events used when disconnected */
export const FALLBACK_QUAKES: QuakeEvent[] = [
  { id: "sim-1", place: "Izu-Bonin Trench, JP", lat: 31.4, lon: 141.6, mag: 5.4, depthKm: 32, timeMs: 0 },
  { id: "sim-2", place: "Sunda Strait, ID", lat: -6.8, lon: 105.2, mag: 4.9, depthKm: 48, timeMs: 0 },
  { id: "sim-3", place: "Atacama Margin, CL", lat: -24.2, lon: -70.4, mag: 5.1, depthKm: 28, timeMs: 0 },
  { id: "sim-4", place: "Aleutian Ridge, US", lat: 52.3, lon: -172.8, mag: 4.6, depthKm: 38, timeMs: 0 },
  { id: "sim-5", place: "Kermadec Arc, NZ", lat: -30.5, lon: -178.1, mag: 5.8, depthKm: 55, timeMs: 0 },
  { id: "sim-6", place: "Aegean Sea, GR", lat: 36.8, lon: 25.4, mag: 4.1, depthKm: 16, timeMs: 0 },
  { id: "sim-7", place: "Mindanao Trench, PH", lat: 8.6, lon: 126.9, mag: 4.7, depthKm: 41, timeMs: 0 },
  { id: "sim-8", place: "San Andreas, US", lat: 35.9, lon: -120.4, mag: 3.8, depthKm: 11, timeMs: 0 },
  { id: "sim-9", place: "Hindu Kush, AF", lat: 36.5, lon: 70.8, mag: 4.5, depthKm: 185, timeMs: 0 },
  { id: "sim-10", place: "Reykjanes Ridge, IS", lat: 63.8, lon: -22.5, mag: 3.6, depthKm: 9, timeMs: 0 },
];

export class QuakeFeed {
  private events: QuakeEvent[] = FALLBACK_QUAKES;
  private mode: "live" | "sim" = "sim";
  private pollTimer: number | null = null;
  private onUpdate?: (events: QuakeEvent[], mode: "live" | "sim") => void;

  start(onUpdate?: (events: QuakeEvent[], mode: "live" | "sim") => void): void {
    this.onUpdate = onUpdate;
    onUpdate?.(this.events, this.mode);
    this.poll();
    this.pollTimer = window.setInterval(() => this.poll(), 5 * 60 * 1000);
  }

  stop(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  getEvents(): QuakeEvent[] {
    return this.events;
  }

  getMode(): "live" | "sim" {
    return this.mode;
  }

  private async poll(): Promise<void> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(USGS_URL, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const features = Array.isArray(json.features) ? json.features : [];
      const parsed: QuakeEvent[] = features
        .slice(0, 32)
        .map((f: Record<string, unknown>) => {
          const props = (f.properties as Record<string, unknown>) || {};
          const geom = (f.geometry as Record<string, unknown>) || {};
          const coords = Array.isArray(geom.coordinates) ? geom.coordinates : [];
          return {
            id: String(f.id ?? Math.random()),
            place: String(props.place ?? "Unknown Sector"),
            lon: Number(coords[0] ?? 0),
            lat: Number(coords[1] ?? 0),
            depthKm: Number(coords[2] ?? 10),
            mag: Number(props.mag ?? 2.5),
            timeMs: Number(props.time ?? Date.now()),
          };
        })
        .filter((q: QuakeEvent) => Number.isFinite(q.lat) && Number.isFinite(q.lon))
        .sort((a: QuakeEvent, b: QuakeEvent) => b.mag - a.mag);

      if (parsed.length > 0) {
        this.events = parsed;
        this.mode = "live";
        this.onUpdate?.(this.events, this.mode);
      }
    } catch {
      this.mode = "sim";
      this.events = FALLBACK_QUAKES;
      this.onUpdate?.(this.events, this.mode);
    } finally {
      clearTimeout(timeout);
    }
  }
}
