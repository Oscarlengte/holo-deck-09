/**
 * Real UTC J2000.0 heliocentric planetary ephemeris calculator.
 * Uses standard NASA JPL low-precision orbital elements (accuracy ~0.5°-1° over 1900–2100).
 */

export type PlanetShaderType =
  | "sun"
  | "mercury"
  | "venus"
  | "earth"
  | "mars"
  | "jupiter"
  | "saturn"
  | "uranus"
  | "neptune";

export interface SolarBodySpec {
  id: string;
  code: string;
  name: string;
  cnName: string;
  type: PlanetShaderType;
  distanceAU: number;
  periodDays: number;
  diameterKm: number;
  tempC: string;
  moons: number;
  inclinationDeg: number;
  axialTiltDeg: number;
  // J2000 mean orbital elements
  L0Deg: number; // mean longitude at J2000.0
  nDegPerDay: number; // mean daily motion
  eccentricity: number;
  perihelionDeg: number;
  ascNodeDeg: number;
  // Compressed aesthetic holographic display geometry
  displayOrbitR: number;
  displayRadius: number;
  explodeY: number;
  colorHex: string;
  summary: string;
}

export const SOLAR_BODIES: SolarBodySpec[] = [
  {
    id: "sun",
    code: "SOL",
    name: "SUN",
    cnName: "太阳",
    type: "sun",
    distanceAU: 0,
    periodDays: 0,
    diameterKm: 1392700,
    tempC: "5,500°C",
    moons: 0,
    inclinationDeg: 0,
    axialTiltDeg: 7.25,
    L0Deg: 0,
    nDegPerDay: 0,
    eccentricity: 0,
    perihelionDeg: 0,
    ascNodeDeg: 0,
    displayOrbitR: 0,
    displayRadius: 0.42,
    explodeY: 0,
    colorHex: "#FFD078",
    summary: "太阳系中心 G2V 黄矮星，占据整个太阳系 99.86% 的质量。",
  },
  {
    id: "mercury",
    code: "MER",
    name: "MERCURY",
    cnName: "水星",
    type: "mercury",
    distanceAU: 0.39,
    periodDays: 87.97,
    diameterKm: 4879,
    tempC: "-180 ~ 430°C",
    moons: 0,
    inclinationDeg: 7.0,
    axialTiltDeg: 0.03,
    L0Deg: 252.25,
    nDegPerDay: 4.09233445,
    eccentricity: 0.2056,
    perihelionDeg: 77.46,
    ascNodeDeg: 48.33,
    displayOrbitR: 0.78,
    displayRadius: 0.068,
    explodeY: -1.15,
    colorHex: "#B8B0A6",
    summary: "距离太阳最近的岩质行星，拥有布满陨石坑的硅酸盐外壳与超大铁核。",
  },
  {
    id: "venus",
    code: "VEN",
    name: "VENUS",
    cnName: "金星",
    type: "venus",
    distanceAU: 0.72,
    periodDays: 224.7,
    diameterKm: 12104,
    tempC: "465°C",
    moons: 0,
    inclinationDeg: 3.39,
    axialTiltDeg: 177.36,
    L0Deg: 181.98,
    nDegPerDay: 1.60213034,
    eccentricity: 0.0068,
    perihelionDeg: 131.53,
    ascNodeDeg: 76.68,
    displayOrbitR: 1.08,
    displayRadius: 0.098,
    explodeY: -0.82,
    colorHex: "#E8C388",
    summary: "被浓厚硫酸云层包裹的高温温室行星，逆向自转周期长达 243 个地球日。",
  },
  {
    id: "earth",
    code: "EAR",
    name: "EARTH",
    cnName: "地球",
    type: "earth",
    distanceAU: 1.0,
    periodDays: 365.256,
    diameterKm: 12742,
    tempC: "15°C avg",
    moons: 1,
    inclinationDeg: 0.0,
    axialTiltDeg: 23.44,
    L0Deg: 100.46,
    nDegPerDay: 0.98560911,
    eccentricity: 0.0167,
    perihelionDeg: 102.94,
    ascNodeDeg: 0.0,
    displayOrbitR: 1.42,
    displayRadius: 0.112,
    explodeY: -0.45,
    colorHex: "#38BDF8",
    summary: "太阳系唯一已知存在液态海洋与生命的行星，携带月球构成稳定的地月系统。",
  },
  {
    id: "mars",
    code: "MAR",
    name: "MARS",
    cnName: "火星",
    type: "mars",
    distanceAU: 1.52,
    periodDays: 686.98,
    diameterKm: 6779,
    tempC: "-65°C avg",
    moons: 2,
    inclinationDeg: 1.85,
    axialTiltDeg: 25.19,
    L0Deg: 355.45,
    nDegPerDay: 0.52403295,
    eccentricity: 0.0934,
    perihelionDeg: 336.04,
    ascNodeDeg: 49.56,
    displayOrbitR: 1.76,
    displayRadius: 0.088,
    explodeY: -0.08,
    colorHex: "#E06D4A",
    summary: "富含氧化铁的红色沙漠行星，拥有太阳系最高火山奥林匹斯山与水手大峡谷。",
  },
  {
    id: "jupiter",
    code: "JUP",
    name: "JUPITER",
    cnName: "木星",
    type: "jupiter",
    distanceAU: 5.2,
    periodDays: 4332.59,
    diameterKm: 139820,
    tempC: "-110°C",
    moons: 95,
    inclinationDeg: 1.31,
    axialTiltDeg: 3.13,
    L0Deg: 34.4,
    nDegPerDay: 0.08309121,
    eccentricity: 0.0489,
    perihelionDeg: 14.75,
    ascNodeDeg: 100.46,
    displayOrbitR: 2.34,
    displayRadius: 0.245,
    explodeY: 0.34,
    colorHex: "#D8A97C",
    summary: "太阳系最大气态巨行星，标志性风暴大红斑与 4 颗伽利略卫星构成微型行星系。",
  },
  {
    id: "saturn",
    code: "SAT",
    name: "SATURN",
    cnName: "土星",
    type: "saturn",
    distanceAU: 9.54,
    periodDays: 10759.22,
    diameterKm: 116460,
    tempC: "-140°C",
    moons: 146,
    inclinationDeg: 2.49,
    axialTiltDeg: 26.73,
    L0Deg: 49.94,
    nDegPerDay: 0.03345965,
    eccentricity: 0.0565,
    perihelionDeg: 92.43,
    ascNodeDeg: 113.66,
    displayOrbitR: 2.86,
    displayRadius: 0.205,
    explodeY: 0.72,
    colorHex: "#E8CF96",
    summary: "以壮观的卡西尼环缝冰晶光环著称，平均密度低于液态水。",
  },
  {
    id: "uranus",
    code: "URA",
    name: "URANUS",
    cnName: "天王星",
    type: "uranus",
    distanceAU: 19.22,
    periodDays: 30688.5,
    diameterKm: 50724,
    tempC: "-195°C",
    moons: 28,
    inclinationDeg: 0.77,
    axialTiltDeg: 97.77,
    L0Deg: 313.23,
    nDegPerDay: 0.01173129,
    eccentricity: 0.0457,
    perihelionDeg: 170.96,
    ascNodeDeg: 74.0,
    displayOrbitR: 3.24,
    displayRadius: 0.145,
    explodeY: 1.06,
    colorHex: "#7CE0E8",
    summary: "冰巨星，自转轴几乎躺倒在黄道面上（97.77°），环绕一圈需 84 年。",
  },
  {
    id: "neptune",
    code: "NEP",
    name: "NEPTUNE",
    cnName: "海王星",
    type: "neptune",
    distanceAU: 30.06,
    periodDays: 60195.0,
    diameterKm: 49244,
    tempC: "-200°C",
    moons: 16,
    inclinationDeg: 1.77,
    axialTiltDeg: 28.32,
    L0Deg: 304.88,
    nDegPerDay: 0.00598105,
    eccentricity: 0.0113,
    perihelionDeg: 44.97,
    ascNodeDeg: 131.78,
    displayOrbitR: 3.58,
    displayRadius: 0.138,
    explodeY: 1.38,
    colorHex: "#4D7EFF",
    summary: "太阳系最外侧冰巨星，大气层中肆虐着时速超 2,100 km/h 的超音速风暴。",
  },
];

export interface PlanetEphemeris {
  id: string;
  lonDeg: number; // real heliocentric ecliptic longitude 0..360°
  lonRad: number;
  dir: { x: number; y: number; z: number };
}

const J2000_UTC_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

/**
 * Computes real heliocentric longitude (0..360°) for all 8 planets at the supplied UTC Date.
 */
export function computePlanetEphemeris(date: Date = new Date()): PlanetEphemeris[] {
  const daysSinceJ2000 = (date.getTime() - J2000_UTC_MS) / 86400000;
  const deg2rad = Math.PI / 180;

  return SOLAR_BODIES.filter((b) => b.id !== "sun").map((body) => {
    const L = normalizeDeg(body.L0Deg + body.nDegPerDay * daysSinceJ2000);
    const M = normalizeDeg(L - body.perihelionDeg) * deg2rad;
    const e = body.eccentricity;
    // First- + second-order equation of center approximation (degrees)
    const eqCenterDeg =
      ((2 * e - 0.25 * e * e * e) * Math.sin(M) +
        1.25 * e * e * Math.sin(2 * M)) *
      (180 / Math.PI);
    const lonDeg = normalizeDeg(L + eqCenterDeg);
    const lonRad = lonDeg * deg2rad;

    const incRad = body.inclinationDeg * deg2rad;
    const nodeRad = body.ascNodeDeg * deg2rad;
    const u = lonRad - nodeRad;
    const y = Math.sin(u) * Math.sin(incRad);
    const horiz = Math.cos(Math.asin(Math.max(-1, Math.min(1, y))));

    return {
      id: body.id,
      lonDeg,
      lonRad,
      dir: {
        x: Math.cos(lonRad) * horiz,
        y,
        z: -Math.sin(lonRad) * horiz,
      },
    };
  });
}
