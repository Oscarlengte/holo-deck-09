/**
 * Pure UTC astronomical calculation of subsolar point and unit direction vector
 * matching Three.js SphereGeometry UV/coordinate convention.
 */
export interface SolarPosition {
  subsolarLatDeg: number;
  subsolarLonDeg: number;
  dir: { x: number; y: number; z: number };
}

export function latLonToSphereVec(
  latDeg: number,
  lonDeg: number,
  radius = 1
): { x: number; y: number; z: number } {
  const phi = ((90 - latDeg) * Math.PI) / 180;
  const theta = ((lonDeg + 180) * Math.PI) / 180;
  return {
    x: -radius * Math.sin(phi) * Math.cos(theta),
    y: radius * Math.cos(phi),
    z: radius * Math.sin(phi) * Math.sin(theta),
  };
}

export function computeSolarTerminator(date: Date = new Date()): SolarPosition {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = (date.getTime() - startOfYear) / 86400000 + 1;
  const utcHours =
    date.getUTCHours() +
    date.getUTCMinutes() / 60 +
    date.getUTCSeconds() / 3600;

  // Approximate solar declination in degrees (-23.44 to +23.44)
  const declRad =
    (-23.44 * Math.PI) / 180 * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10));
  const subsolarLatDeg = (declRad * 180) / Math.PI;

  // Equation of time approximation (minutes)
  const b = ((2 * Math.PI) / 365) * (dayOfYear - 81);
  const eqTimeMin = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);

  // Subsolar longitude: solar noon (12:00) sits at 0 deg lon
  let subsolarLonDeg = (12 - utcHours - eqTimeMin / 60) * 15;
  while (subsolarLonDeg > 180) subsolarLonDeg -= 360;
  while (subsolarLonDeg < -180) subsolarLonDeg += 360;

  return {
    subsolarLatDeg,
    subsolarLonDeg,
    dir: latLonToSphereVec(subsolarLatDeg, subsolarLonDeg, 1),
  };
}
