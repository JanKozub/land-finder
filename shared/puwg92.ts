/**
 * PUWG 1992 (EPSG:2180), the Polish national grid used by geoportal services: a Transverse Mercator on GRS80 with
 * the central meridian 19°E, scale 0.9993, false easting 500 000 and false northing −5 300 000.
 * Krüger series to n³ — accurate to about a millimetre inside Poland.
 */
const A_AXIS = 6378137;
const FLATTENING = 1 / 298.257222101;
const K0 = 0.9993;
const LON0 = (19 * Math.PI) / 180;
const FALSE_EASTING = 500_000;
const FALSE_NORTHING = -5_300_000;

const N = FLATTENING / (2 - FLATTENING);
const RADIUS = (A_AXIS / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64);
const ALPHA = [N / 2 - (2 * N ** 2) / 3 + (5 * N ** 3) / 16, (13 * N ** 2) / 48 - (3 * N ** 3) / 5, (61 * N ** 3) / 240];
const BETA = [N / 2 - (2 * N ** 2) / 3 + (37 * N ** 3) / 96, N ** 2 / 48 + N ** 3 / 15, (17 * N ** 3) / 480];
const DELTA = [2 * N - (2 * N ** 2) / 3 - 2 * N ** 3, (7 * N ** 2) / 3 - (8 * N ** 3) / 5, (56 * N ** 3) / 15];
const C = (2 * Math.sqrt(N)) / (1 + N);

export interface Puwg92 {
  northing: number;
  easting: number;
}

export function wgs84ToPuwg92(lat: number, lon: number): Puwg92 {
  const phi = (lat * Math.PI) / 180;
  const dLon = (lon * Math.PI) / 180 - LON0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - C * Math.atanh(C * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(dLon));
  const eta = Math.atanh(Math.sin(dLon) / Math.sqrt(1 + t * t));
  let n = xi;
  let e = eta;
  ALPHA.forEach((a, i) => {
    const j = 2 * (i + 1);
    n += a * Math.sin(j * xi) * Math.cosh(j * eta);
    e += a * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  return { northing: FALSE_NORTHING + K0 * RADIUS * n, easting: FALSE_EASTING + K0 * RADIUS * e };
}

export function puwg92ToWgs84(northing: number, easting: number): { lat: number; lon: number } {
  const xi = (northing - FALSE_NORTHING) / (K0 * RADIUS);
  const eta = (easting - FALSE_EASTING) / (K0 * RADIUS);
  let xiP = xi;
  let etaP = eta;
  BETA.forEach((b, i) => {
    const j = 2 * (i + 1);
    xiP -= b * Math.sin(j * xi) * Math.cosh(j * eta);
    etaP -= b * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  const chi = Math.asin(Math.sin(xiP) / Math.cosh(etaP));
  let phi = chi;
  DELTA.forEach((d, i) => {
    phi += d * Math.sin(2 * (i + 1) * chi);
  });
  const lon = LON0 + Math.atan2(Math.sinh(etaP), Math.cos(xiP));
  return { lat: (phi * 180) / Math.PI, lon: (lon * 180) / Math.PI };
}
