import type {
  AuroraTelemetry,
  EarthLayerFlags,
  FlightEvent,
  SatelliteOrbit,
  WeatherStormEvent,
} from "../engine/types";
import { DEFAULT_EARTH_LAYERS } from "../engine/types";

const OPENSKY_URL = "https://opensky-network.org/api/states/all";
const EONET_STORMS_URL =
  "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms&limit=16";
const NOAA_KP_URL =
  "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json";
const CELESTRAK_STATIONS_URL =
  "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json";

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371;

// ---------------------------------------------------------------------------
// 1. Live Flights (OpenSky Network) + 48 Great-Circle Fallback Trunk Routes
// ---------------------------------------------------------------------------
interface TrunkRoute {
  callsign: string;
  country: string;
  route: string;
  from: [number, number];
  to: [number, number];
  altM: number;
  velKmh: number;
  phase: number;
}

const CITY_COORDS: Record<string, [number, number]> = {
  PEK: [40.08, 116.58],
  PVG: [31.14, 121.81],
  HKG: [22.31, 113.91],
  NRT: [35.76, 140.39],
  ICN: [37.46, 126.44],
  SIN: [1.36, 103.99],
  BKK: [13.69, 100.75],
  SYD: [-33.95, 151.18],
  AKL: [-37.01, 174.79],
  DEL: [28.56, 77.1],
  DXB: [25.25, 55.36],
  DOH: [25.27, 51.61],
  IST: [41.27, 28.75],
  LHR: [51.47, -0.45],
  CDG: [49.01, 2.55],
  FRA: [50.03, 8.57],
  AMS: [52.31, 4.76],
  MAD: [40.47, -3.57],
  JFK: [40.64, -73.78],
  ORD: [41.97, -87.9],
  LAX: [33.94, -118.41],
  SFO: [37.62, -122.38],
  YYZ: [43.68, -79.63],
  GRU: [-23.43, -46.47],
  EZE: [-34.82, -58.54],
  JNB: [-26.14, 28.25],
  CAI: [30.12, 31.41],
  MEX: [19.44, -99.07],
};

const ROUTE_DEFS: Array<[string, string, string, string]> = [
  ["CCA981", "China", "PEK", "JFK"],
  ["CCA988", "China", "LAX", "PEK"],
  ["CES583", "China", "PVG", "LAX"],
  ["CSN328", "China", "LAX", "HKG"],
  ["CHH795", "China", "PVG", "FRA"],
  ["CPA840", "Hong Kong", "HKG", "JFK"],
  ["CPA111", "Hong Kong", "HKG", "SYD"],
  ["ANA007", "Japan", "NRT", "SFO"],
  ["ANA212", "Japan", "LHR", "NRT"],
  ["JAL006", "Japan", "NRT", "JFK"],
  ["KAL081", "Korea", "ICN", "JFK"],
  ["KAL902", "Korea", "CDG", "ICN"],
  ["SIA024", "Singapore", "SIN", "JFK"],
  ["SIA322", "Singapore", "SIN", "LHR"],
  ["SIA231", "Singapore", "SIN", "SYD"],
  ["THA910", "Thailand", "BKK", "LHR"],
  ["THA475", "Thailand", "BKK", "SYD"],
  ["UAE001", "UAE", "DXB", "LHR"],
  ["UAE201", "UAE", "DXB", "JFK"],
  ["UAE215", "UAE", "DXB", "LAX"],
  ["UAE412", "UAE", "DXB", "SYD"],
  ["QTR701", "Qatar", "DOH", "JFK"],
  ["QTR870", "Qatar", "DOH", "PVG"],
  ["THY001", "Turkey", "IST", "JFK"],
  ["THY026", "Turkey", "PVG", "IST"],
  ["BAW117", "UK", "LHR", "JFK"],
  ["BAW005", "UK", "LHR", "NRT"],
  ["BAW055", "UK", "LHR", "JNB"],
  ["AFR116", "France", "CDG", "PVG"],
  ["AFR006", "France", "CDG", "JFK"],
  ["AFR454", "France", "CDG", "GRU"],
  ["DLH720", "Germany", "FRA", "PEK"],
  ["DLH454", "Germany", "FRA", "SFO"],
  ["DLH506", "Germany", "FRA", "GRU"],
  ["KLM895", "Netherlands", "AMS", "PVG"],
  ["KLM601", "Netherlands", "AMS", "LAX"],
  ["IBE682", "Spain", "MAD", "GRU"],
  ["IBE640", "Spain", "MAD", "MEX"],
  ["UAL857", "USA", "SFO", "PVG"],
  ["UAL001", "USA", "SFO", "SIN"],
  ["DAL120", "USA", "JFK", "LHR"],
  ["AAL169", "USA", "LAX", "NRT"],
  ["ACA015", "Canada", "YYZ", "HKG"],
  ["QFA001", "Australia", "SYD", "LHR"],
  ["QFA011", "Australia", "SYD", "LAX"],
  ["ANZ006", "New Zealand", "AKL", "LAX"],
  ["AIC101", "India", "DEL", "JFK"],
  ["SAA203", "South Africa", "JNB", "JFK"],
];

const TRUNK_ROUTES: TrunkRoute[] = ROUTE_DEFS.map(([callsign, country, fromCode, toCode], i) => ({
  callsign,
  country,
  route: `${fromCode}-${toCode}`,
  from: CITY_COORDS[fromCode],
  to: CITY_COORDS[toCode],
  altM: 9800 + (i % 6) * 450,
  velKmh: 840 + (i % 5) * 28,
  phase: (i * 0.173) % 1,
}));

function latLonToUnit(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

function unitToLatLon(x: number, y: number, z: number): { lat: number; lon: number } {
  const hyp = Math.hypot(x, y);
  return {
    lat: Math.atan2(z, hyp) * RAD,
    lon: Math.atan2(y, x) * RAD,
  };
}

function computeBearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const p1 = lat1 * DEG;
  const p2 = lat2 * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD) + 360) % 360;
}

function slerpLatLon(
  from: [number, number],
  to: [number, number],
  t: number
): { lat: number; lon: number; headingDeg: number } {
  const a = latLonToUnit(from[0], from[1]);
  const b = latLonToUnit(to[0], to[1]);
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const omega = Math.acos(dot);

  const sample = (u: number) => {
    if (omega < 0.0001) return { lat: from[0], lon: from[1] };
    const sinO = Math.sin(omega);
    const s0 = Math.sin((1 - u) * omega) / sinO;
    const s1 = Math.sin(u * omega) / sinO;
    return unitToLatLon(a[0] * s0 + b[0] * s1, a[1] * s0 + b[1] * s1, a[2] * s0 + b[2] * s1);
  };

  const cur = sample(t);
  const next = sample(Math.min(1, t + 0.01));
  const headingDeg = computeBearingDeg(cur.lat, cur.lon, next.lat, next.lon);
  return { lat: cur.lat, lon: cur.lon, headingDeg };
}

/**
 * Pure deterministic simulation of 48 international trunk flights advancing along great circles.
 */
export function simulateFlights(timeMs: number): FlightEvent[] {
  const tSec = timeMs / 1000;
  return TRUNK_ROUTES.map((r, i) => {
    const cycleSec = 420 + (i % 7) * 55;
    const progress = (r.phase + tSec / cycleSec) % 1;
    const { lat, lon, headingDeg } = slerpLatLon(r.from, r.to, progress);
    return {
      id: `sim-flt-${r.callsign}`,
      callsign: r.callsign,
      country: r.country,
      route: r.route,
      lat,
      lon,
      altM: r.altM,
      velKmh: r.velKmh,
      headingDeg,
      mode: "sim",
    };
  });
}

function advanceByHeading(
  latDeg: number,
  lonDeg: number,
  headingDeg: number,
  distanceKm: number
): { lat: number; lon: number } {
  const d = distanceKm / EARTH_RADIUS_KM;
  const brng = headingDeg * DEG;
  const p1 = latDeg * DEG;
  const l1 = lonDeg * DEG;
  const sinP2 = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(brng);
  const p2 = Math.asin(Math.max(-1, Math.min(1, sinP2)));
  const l2 =
    l1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(p1),
      Math.cos(d) - Math.sin(p1) * Math.sin(p2)
    );
  let lon = l2 * RAD;
  while (lon > 180) lon -= 360;
  while (lon < -180) lon += 360;
  return { lat: p2 * RAD, lon };
}

// ---------------------------------------------------------------------------
// 2. Global Weather / Typhoons (NASA EONET v3) + 6 Global Fallback Cyclones
// ---------------------------------------------------------------------------
export const FALLBACK_STORMS: WeatherStormEvent[] = [
  {
    id: "sim-typhoon-nw",
    name: "TYPHOON KESTREL (SIM)",
    category: "Super Typhoon · Cat 4",
    windKmh: 215,
    lat: 19.4,
    lon: 132.8,
    hemisphere: "N",
    track: [
      { lat: 14.2, lon: 142.5 },
      { lat: 16.0, lon: 138.8 },
      { lat: 17.8, lon: 135.4 },
      { lat: 19.4, lon: 132.8 },
      { lat: 21.8, lon: 129.6 },
    ],
    mode: "sim",
  },
  {
    id: "sim-hurricane-atl",
    name: "HURRICANE VERA (SIM)",
    category: "Hurricane · Cat 3",
    windKmh: 185,
    lat: 23.6,
    lon: -68.4,
    hemisphere: "N",
    track: [
      { lat: 17.8, lon: -55.2 },
      { lat: 19.5, lon: -60.1 },
      { lat: 21.6, lon: -64.8 },
      { lat: 23.6, lon: -68.4 },
      { lat: 26.8, lon: -72.0 },
    ],
    mode: "sim",
  },
  {
    id: "sim-cyclone-bob",
    name: "CYCLONE ARJUN (SIM)",
    category: "Tropical Cyclone · Cat 2",
    windKmh: 158,
    lat: 15.2,
    lon: 88.6,
    hemisphere: "N",
    track: [
      { lat: 10.4, lon: 92.2 },
      { lat: 12.6, lon: 90.8 },
      { lat: 15.2, lon: 88.6 },
      { lat: 18.2, lon: 86.2 },
    ],
    mode: "sim",
  },
  {
    id: "sim-cyclone-sio",
    name: "CYCLONE TALIA (SIM)",
    category: "Tropical Cyclone · Cat 3",
    windKmh: 176,
    lat: -18.5,
    lon: 64.2,
    hemisphere: "S",
    track: [
      { lat: -14.2, lon: 73.5 },
      { lat: -16.1, lon: 68.8 },
      { lat: -18.5, lon: 64.2 },
      { lat: -21.6, lon: 60.1 },
    ],
    mode: "sim",
  },
  {
    id: "sim-low-npac",
    name: "ALEUTIAN LOW (SIM)",
    category: "Extratropical Storm",
    windKmh: 128,
    lat: 47.8,
    lon: -162.4,
    hemisphere: "N",
    track: [
      { lat: 43.0, lon: -175.0 },
      { lat: 45.4, lon: -168.6 },
      { lat: 47.8, lon: -162.4 },
      { lat: 50.6, lon: -155.8 },
    ],
    mode: "sim",
  },
  {
    id: "sim-cyclone-coral",
    name: "CYCLONE MIRA (SIM)",
    category: "Tropical Cyclone · Cat 1",
    windKmh: 132,
    lat: -17.2,
    lon: 156.4,
    hemisphere: "S",
    track: [
      { lat: -13.0, lon: 162.2 },
      { lat: -15.1, lon: 159.4 },
      { lat: -17.2, lon: 156.4 },
      { lat: -20.2, lon: 153.2 },
    ],
    mode: "sim",
  },
];

// ---------------------------------------------------------------------------
// 3. Real-Time Aurora (NOAA SWPC Planetary K-Index)
// ---------------------------------------------------------------------------
export function kpToStormScale(kp: number): string {
  if (kp >= 9) return "G5 EXTREME";
  if (kp >= 8) return "G4 SEVERE";
  if (kp >= 7) return "G3 STRONG";
  if (kp >= 6) return "G2 MODERATE";
  if (kp >= 5) return "G1 MINOR";
  if (kp >= 3.5) return "G0 ACTIVE";
  return "G0 QUIET";
}

const FALLBACK_AURORA: AuroraTelemetry = {
  kp: 3.6,
  scale: kpToStormScale(3.6),
  updatedAt: "SIMULATION",
  mode: "sim",
};

// ---------------------------------------------------------------------------
// 4. Satellite Constellation (CelesTrak + 180-Sat Multi-Shell Propagator)
// ---------------------------------------------------------------------------
export function buildSatelliteConstellation(): SatelliteOrbit[] {
  const sats: SatelliteOrbit[] = [
    // 4 Flagship clickable satellites
    {
      id: "sat-tiangong",
      name: "TIANGONG 天宫空间站",
      group: "station",
      incDeg: 41.47,
      raanDeg: 18,
      phaseDeg: 42,
      periodSec: 5520,
      altKm: 392,
      flagship: true,
    },
    {
      id: "sat-hubble",
      name: "HUBBLE 哈勃望远镜",
      group: "station",
      incDeg: 28.47,
      raanDeg: 145,
      phaseDeg: 210,
      periodSec: 5720,
      altKm: 535,
      flagship: true,
    },
    {
      id: "sat-starlink-flag",
      name: "STARLINK-31420",
      group: "starlink",
      incDeg: 53.2,
      raanDeg: 72,
      phaseDeg: 118,
      periodSec: 5740,
      altKm: 550,
      flagship: true,
    },
    {
      id: "sat-beidou-flag",
      name: "BEIDOU-3 M21 北斗",
      group: "nav",
      incDeg: 55.0,
      raanDeg: 230,
      phaseDeg: 64,
      periodSec: 46300,
      altKm: 21528,
      flagship: true,
    },
  ];

  // Fill LEO Starlink shell up to 110 total LEO (109 + flagship = 110)
  for (let i = 0; i < 107; i++) {
    const plane = i % 10;
    const slot = Math.floor(i / 10);
    sats.push({
      id: `sat-sl-${i}`,
      name: `STARLINK-${1020 + i * 7}`,
      group: "starlink",
      incDeg: 53.0 + (plane % 3) * 0.4,
      raanDeg: plane * 36,
      phaseDeg: slot * 32.7 + plane * 11,
      periodSec: 5740 + (i % 5) * 40,
      altKm: 545 + (i % 6) * 8,
    });
  }

  // 34 Polar Weather / Earth-Observation satellites (97.5° sun-synchronous)
  for (let i = 0; i < 34; i++) {
    const plane = i % 4;
    const slot = Math.floor(i / 4);
    sats.push({
      id: `sat-wx-${i}`,
      name: `METEOSAT-LEO-${i + 1}`,
      group: "weather",
      incDeg: 97.5 + (plane % 2) * 0.6,
      raanDeg: plane * 45 + 15,
      phaseDeg: slot * 40 + plane * 17,
      periodSec: 6080,
      altKm: 820 + (i % 4) * 18,
    });
  }

  // 35 MEO GPS / BeiDou / Galileo navigation satellites (total = 4 + 107 + 34 + 35 = 180)
  for (let i = 0; i < 35; i++) {
    const plane = i % 6;
    const slot = Math.floor(i / 6);
    sats.push({
      id: `sat-nav-${i}`,
      name: `GNSS-M${i + 1}`,
      group: "nav",
      incDeg: 55.0 + (plane % 2) * 1.0,
      raanDeg: plane * 60,
      phaseDeg: slot * 60 + plane * 15,
      periodSec: 43200,
      altKm: 20200 + (i % 3) * 400,
    });
  }

  return sats;
}

export function propagateSatellite(
  sat: SatelliteOrbit,
  timeSec: number
): { lat: number; lon: number; radiusMul: number } {
  // Visual orbital multiplier keeps MEO visible around globe without shrinking out of frame
  const meanMotion = (2 * Math.PI) / sat.periodSec;
  const speedBoost = sat.group === "nav" ? 8 : 6; // smooth visible motion
  const u = sat.phaseDeg * DEG + timeSec * meanMotion * speedBoost;
  const inc = sat.incDeg * DEG;
  const earthRot = (timeSec * 2 * Math.PI) / 86164;
  const raan = sat.raanDeg * DEG - earthRot * 0.35;

  const latRad = Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(u))));
  const lonRad = raan + Math.atan2(Math.cos(inc) * Math.sin(u), Math.cos(u));
  let lon = lonRad * RAD;
  while (lon > 180) lon -= 360;
  while (lon < -180) lon += 360;

  const radiusMul =
    sat.group === "station"
      ? 1.15
      : sat.group === "starlink"
        ? 1.2
        : sat.group === "weather"
          ? 1.28
          : 1.54;

  return { lat: latRad * RAD, lon, radiusMul };
}

export interface EarthLayersSnapshot {
  flights: FlightEvent[];
  flightMode: "live" | "sim";
  storms: WeatherStormEvent[];
  weatherMode: "live" | "sim";
  aurora: AuroraTelemetry;
  satellites: SatelliteOrbit[];
  satMode: "live" | "sim";
}

/**
 * Lazy on-demand real-time multi-layer intelligence feed.
 * Only polls external APIs for layers that are currently toggled ON.
 */
export class EarthLayersFeed {
  private enabled: EarthLayerFlags = { ...DEFAULT_EARTH_LAYERS };
  private onUpdate?: (snap: EarthLayersSnapshot) => void;

  private liveFlights: Array<FlightEvent & { polledAtMs: number }> = [];
  private flightMode: "live" | "sim" = "sim";
  private flightTimer: number | null = null;
  private flightStarted = false;

  private storms: WeatherStormEvent[] = FALLBACK_STORMS;
  private weatherMode: "live" | "sim" = "sim";
  private weatherTimer: number | null = null;
  private weatherStarted = false;

  private aurora: AuroraTelemetry = FALLBACK_AURORA;
  private auroraTimer: number | null = null;
  private auroraStarted = false;

  private satellites: SatelliteOrbit[] = buildSatelliteConstellation();
  private satMode: "live" | "sim" = "sim";
  private satTimer: number | null = null;
  private satStarted = false;

  setOnUpdate(cb: (snap: EarthLayersSnapshot) => void): void {
    this.onUpdate = cb;
  }

  setEnabledLayers(layers: EarthLayerFlags): void {
    this.enabled = { ...layers };

    if (layers.flights && !this.flightStarted) {
      this.flightStarted = true;
      this.pollFlights();
      this.flightTimer = window.setInterval(() => {
        if (this.enabled.flights) this.pollFlights();
      }, 30000);
    }

    if (layers.weather && !this.weatherStarted) {
      this.weatherStarted = true;
      this.pollWeather();
      this.weatherTimer = window.setInterval(() => {
        if (this.enabled.weather) this.pollWeather();
      }, 10 * 60 * 1000);
    }

    if (layers.aurora && !this.auroraStarted) {
      this.auroraStarted = true;
      this.pollAurora();
      this.auroraTimer = window.setInterval(() => {
        if (this.enabled.aurora) this.pollAurora();
      }, 10 * 60 * 1000);
    }

    if (layers.satellites && !this.satStarted) {
      this.satStarted = true;
      this.pollSatellites();
      this.satTimer = window.setInterval(() => {
        if (this.enabled.satellites) this.pollSatellites();
      }, 15 * 60 * 1000);
    }

    this.emit();
  }

  stop(): void {
    if (this.flightTimer !== null) clearInterval(this.flightTimer);
    if (this.weatherTimer !== null) clearInterval(this.weatherTimer);
    if (this.auroraTimer !== null) clearInterval(this.auroraTimer);
    if (this.satTimer !== null) clearInterval(this.satTimer);
    this.flightTimer = null;
    this.weatherTimer = null;
    this.auroraTimer = null;
    this.satTimer = null;
  }

  private emit(): void {
    this.onUpdate?.(this.getSnapshot());
  }

  getFlights(nowMs = Date.now()): FlightEvent[] {
    if (this.flightMode === "live" && this.liveFlights.length > 0) {
      return this.liveFlights.map((f) => {
        const dtHr = Math.min(0.08, Math.max(0, (nowMs - f.polledAtMs) / 3600000));
        const pos = advanceByHeading(f.lat, f.lon, f.headingDeg, f.velKmh * dtHr);
        return {
          id: f.id,
          callsign: f.callsign,
          country: f.country,
          lat: pos.lat,
          lon: pos.lon,
          altM: f.altM,
          velKmh: f.velKmh,
          headingDeg: f.headingDeg,
          mode: "live",
        };
      });
    }
    return simulateFlights(nowMs);
  }

  getStorms(): WeatherStormEvent[] {
    return this.storms;
  }

  getAurora(): AuroraTelemetry {
    return this.aurora;
  }

  getSatellites(): SatelliteOrbit[] {
    return this.satellites;
  }

  getSnapshot(nowMs = Date.now()): EarthLayersSnapshot {
    return {
      flights: this.getFlights(nowMs),
      flightMode: this.flightMode,
      storms: this.storms,
      weatherMode: this.weatherMode,
      aurora: this.aurora,
      satellites: this.satellites,
      satMode: this.satMode,
    };
  }

  private async pollFlights(): Promise<void> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(OPENSKY_URL, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { states?: unknown[][] };
      const states = Array.isArray(json.states) ? json.states : [];

      // Bucket globally on a coarse 18°x18° grid to keep balanced worldwide coverage
      const buckets = new Map<string, FlightEvent & { polledAtMs: number }>();
      const polledAtMs = Date.now();
      for (const s of states) {
        if (!Array.isArray(s) || s.length < 11) continue;
        const onGround = Boolean(s[8]);
        const lon = Number(s[5]);
        const lat = Number(s[6]);
        if (onGround || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const icao = String(s[0] ?? "").trim();
        const callsign = String(s[1] ?? "").trim() || icao.toUpperCase();
        const country = String(s[2] ?? "Unknown");
        const altM = Number(s[7] ?? s[13] ?? 10000);
        const velMs = Number(s[9] ?? 240);
        const headingDeg = Number(s[10] ?? 0);
        const bKey = `${Math.floor((lat + 90) / 18)}_${Math.floor((lon + 180) / 18)}`;
        if (buckets.has(bKey)) continue;
        buckets.set(bKey, {
          id: `live-flt-${icao || callsign}`,
          callsign,
          country,
          lat,
          lon,
          altM: Number.isFinite(altM) ? Math.max(500, altM) : 10000,
          velKmh: Number.isFinite(velMs) ? Math.max(120, velMs * 3.6) : 840,
          headingDeg: Number.isFinite(headingDeg) ? headingDeg : 0,
          mode: "live",
          polledAtMs,
        });
        if (buckets.size >= 80) break;
      }

      if (buckets.size >= 10) {
        this.liveFlights = Array.from(buckets.values());
        this.flightMode = "live";
        this.emit();
      }
    } catch {
      this.flightMode = "sim";
      this.emit();
    } finally {
      clearTimeout(timeout);
    }
  }

  private async pollWeather(): Promise<void> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(EONET_STORMS_URL, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        events?: Array<{
          id?: string;
          title?: string;
          geometry?: Array<{ coordinates?: [number, number]; magnitudeValue?: number }>;
        }>;
      };
      const events = Array.isArray(json.events) ? json.events : [];
      const parsed: WeatherStormEvent[] = [];

      for (const ev of events) {
        const geoms = Array.isArray(ev.geometry) ? ev.geometry : [];
        const track = geoms
          .filter((g) => Array.isArray(g.coordinates) && g.coordinates.length >= 2)
          .map((g) => ({
            lon: Number(g.coordinates![0]),
            lat: Number(g.coordinates![1]),
          }))
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));

        if (track.length === 0) continue;
        const latest = track[track.length - 1];
        const magKnots = Number(geoms[geoms.length - 1]?.magnitudeValue ?? 75);
        const windKmh = Number.isFinite(magKnots)
          ? Math.round(magKnots * 1.852)
          : 140;
        parsed.push({
          id: `live-storm-${ev.id ?? parsed.length}`,
          name: String(ev.title ?? "Severe Storm"),
          category: windKmh >= 178 ? "Major Cyclone" : windKmh >= 119 ? "Typhoon / Hurricane" : "Tropical Storm",
          windKmh,
          lat: latest.lat,
          lon: latest.lon,
          hemisphere: latest.lat >= 0 ? "N" : "S",
          track: track.slice(-16),
          mode: "live",
        });
      }

      if (parsed.length > 0) {
        this.storms = parsed;
        this.weatherMode = "live";
      } else {
        this.storms = FALLBACK_STORMS;
        this.weatherMode = "sim";
      }
      this.emit();
    } catch {
      this.storms = FALLBACK_STORMS;
      this.weatherMode = "sim";
      this.emit();
    } finally {
      clearTimeout(timeout);
    }
  }

  private async pollAurora(): Promise<void> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(NOAA_KP_URL, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json()) as unknown[];
      if (Array.isArray(rows) && rows.length > 1) {
        const last = rows[rows.length - 1];
        if (Array.isArray(last) && last.length >= 2) {
          const kp = Number(last[1]);
          if (Number.isFinite(kp)) {
            this.aurora = {
              kp: Math.max(0, Math.min(9, kp)),
              scale: kpToStormScale(kp),
              updatedAt: String(last[0] ?? "LIVE UTC"),
              mode: "live",
            };
            this.emit();
            return;
          }
        }
      }
      throw new Error("Invalid Kp payload");
    } catch {
      this.aurora = FALLBACK_AURORA;
      this.emit();
    } finally {
      clearTimeout(timeout);
    }
  }

  private async pollSatellites(): Promise<void> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(CELESTRAK_STATIONS_URL, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as Array<{
        OBJECT_NAME?: string;
        INCLINATION?: number;
        RA_OF_ASC_NODE?: number;
        MEAN_ANOMALY?: number;
        MEAN_MOTION?: number;
      }>;
      if (Array.isArray(json) && json.length > 0) {
        const css = json.find((s) => /CSS|TIANHE|TIANGONG/i.test(s.OBJECT_NAME ?? ""));
        const hst = json.find((s) => /HST|HUBBLE/i.test(s.OBJECT_NAME ?? ""));
        const next = buildSatelliteConstellation();
        if (css && Number.isFinite(css.INCLINATION)) {
          next[0] = {
            ...next[0],
            incDeg: Number(css.INCLINATION),
            raanDeg: Number(css.RA_OF_ASC_NODE ?? next[0].raanDeg),
            phaseDeg: Number(css.MEAN_ANOMALY ?? next[0].phaseDeg),
            periodSec: css.MEAN_MOTION ? 86400 / Number(css.MEAN_MOTION) : next[0].periodSec,
          };
        }
        if (hst && Number.isFinite(hst.INCLINATION)) {
          next[1] = {
            ...next[1],
            incDeg: Number(hst.INCLINATION),
            raanDeg: Number(hst.RA_OF_ASC_NODE ?? next[1].raanDeg),
            phaseDeg: Number(hst.MEAN_ANOMALY ?? next[1].phaseDeg),
            periodSec: hst.MEAN_MOTION ? 86400 / Number(hst.MEAN_MOTION) : next[1].periodSec,
          };
        }
        this.satellites = next;
        this.satMode = "live";
        this.emit();
      }
    } catch {
      this.satMode = "sim";
      this.emit();
    } finally {
      clearTimeout(timeout);
    }
  }
}
