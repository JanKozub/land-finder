import type { PlotBucket, RcnBenchmark } from "../../shared/deals";
import { haversineKm } from "../../shared/geo";
import { AREA_RATIO, RADII_KM } from "../deals/score";
import type { RcnParcel } from "./parse";

export interface RcnTransaction {
  id: string;
  soldAt: Date;
  price: number;
  areaM2: number;
  ppm2: number;
  bucket: PlotBucket;
  lat: number;
  lon: number;
  parcels: number;
}

/** Sales older than this say little about today's prices. */
export const RCN_MAX_AGE_MONTHS = 24;
export const RCN_MIN_COMPARABLES = 5;
const MIN_AREA_M2 = 100;
const MAX_PPM2 = 20_000;

/**
 * Land type from the local-plan designations of a transaction's parcels. Null means "roads only": such sales
 * (shares in access roads, strips for widening) are not land anyone compares a plot with.
 */
export function rcnBucket(zonings: readonly (string | null)[]): PlotBucket | null {
  const parts = zonings.flatMap((z) => (z ? z.split(";") : [])).map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => /MieszkanioweJednorodzinn/i.test(p))) return "building";
  if (parts.length && parts.every((p) => /Drog|Komunikac/i.test(p))) return null;
  if (parts.some((p) => /Rolnicz/i.test(p))) return "agricultural";
  if (parts.some((p) => /^las$|Lesn/i.test(p))) return "forest";
  if (parts.some((p) => /Rekreac|Letnisk/i.test(p))) return "recreational";
  return "other";
}

type ParcelLike = Pick<RcnParcel, "transactionId" | "parcelId" | "soldAt" | "transactionType" | "price" | "share" | "propertyAreaM2" | "parcelAreaM2" | "zoning" | "lat" | "lon">;

/**
 * Folds parcels into free-market sales of whole properties with a usable price per m². Shares, tenders, sales at a
 * discount and anything with an absurd price per m² (typos, token prices) are dropped.
 */
export function aggregateTransactions(parcels: readonly ParcelLike[]): RcnTransaction[] {
  const byTransaction = new Map<string, ParcelLike[]>();
  for (const p of parcels) {
    const arr = byTransaction.get(p.transactionId) ?? [];
    arr.push(p);
    byTransaction.set(p.transactionId, arr);
  }
  const out: RcnTransaction[] = [];
  for (const [id, rows] of byTransaction) {
    const first = rows[0]!;
    if (first.transactionType !== "wolnyRynek" || first.price <= 0) continue;
    if (rows.some((r) => r.share !== "1/1")) continue;
    const distinct = [...new Map(rows.map((r) => [r.parcelId, r])).values()];
    const bucket = rcnBucket(distinct.map((r) => r.zoning));
    if (bucket === null) continue;
    const propertyAreas = new Set(distinct.map((r) => r.propertyAreaM2));
    const summed = distinct.reduce((sum, r) => sum + (r.parcelAreaM2 ?? 0), 0);
    const [onlyArea] = propertyAreas;
    const areaM2 = propertyAreas.size === 1 && onlyArea ? onlyArea : summed;
    if (areaM2 < MIN_AREA_M2) continue;
    const ppm2 = first.price / areaM2;
    if (ppm2 < 1 || ppm2 > MAX_PPM2) continue;
    const largest = distinct.reduce((a, b) => ((b.parcelAreaM2 ?? 0) > (a.parcelAreaM2 ?? 0) ? b : a));
    out.push({ id, soldAt: first.soldAt, price: first.price, areaM2, ppm2, bucket, lat: largest.lat, lon: largest.lon, parcels: distinct.length });
  }
  return out;
}

/** Median sale price per m² of comparable land sold nearby, with the same widening radii as the asking-price median. */
export function rcnBenchmark(
  c: { lat: number; lon: number; areaM2: number; bucket: PlotBucket },
  transactions: readonly RcnTransaction[],
  now: Date,
): RcnBenchmark | null {
  const since = new Date(now);
  since.setMonth(since.getMonth() - RCN_MAX_AGE_MONTHS);
  const maxRadius = RADII_KM[RADII_KM.length - 1]!;
  const near: { km: number; ppm2: number }[] = [];
  for (const t of transactions) {
    if (t.bucket !== c.bucket || t.soldAt < since) continue;
    const ratio = t.areaM2 / c.areaM2;
    if (ratio > AREA_RATIO || ratio < 1 / AREA_RATIO) continue;
    if (Math.abs(t.lat - c.lat) > maxRadius / 111) continue;
    const km = haversineKm(c.lat, c.lon, t.lat, t.lon);
    if (km <= maxRadius) near.push({ km, ppm2: t.ppm2 });
  }
  const radiusKm = RADII_KM.find((r) => near.filter((n) => n.km <= r).length >= RCN_MIN_COMPARABLES);
  if (radiusKm === undefined) return null;
  const prices = near.filter((n) => n.km <= radiusKm).map((n) => n.ppm2).sort((a, b) => a - b);
  const mid = prices.length >> 1;
  const median = prices.length % 2 ? prices[mid]! : (prices[mid - 1]! + prices[mid]!) / 2;
  return { medianPpm2: Math.round(median), comparables: prices.length, radiusKm, months: RCN_MAX_AGE_MONTHS };
}
