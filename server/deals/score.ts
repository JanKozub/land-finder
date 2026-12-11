import type { DealBreakdown, DealFlag, DealSignal, PlotBucket, PriceDrop, RcnBenchmark } from "../../shared/deals";
import { haversineKm } from "../../shared/geo";

export interface DealCandidate {
  id: number;
  lat: number;
  lon: number;
  areaM2: number;
  price: number;
  /** Inactive offers are never scored; they only widen the pool of comparables. */
  isActive: boolean;
  isPrivate: boolean | null;
  bucket: PlotBucket;
  negotiable: boolean;
  /** Hints and red flags found in the listings' titles and descriptions (see flags.ts). */
  textSignals: readonly DealSignal[];
  textFlags: readonly DealFlag[];
  drop: PriceDrop | null;
  /** What comparable land really sold for nearby, when known. */
  rcn?: RcnBenchmark | null;
}

export interface DealResult {
  score: number;
  deal: DealBreakdown;
}

export interface ScoreOptions {
  /** Price drops below this percentage are stored but earn no bonus. */
  minDropPct: number;
}

/** Fewer comparables than this and the median says too little, so the offer stays unscored. */
export const MIN_COMPARABLES = 8;
/** The search for comparables widens through these radii until there are enough. */
export const RADII_KM = [3, 6, 10] as const;
/**
 * How much a gap to the median counts at each radius: prices per m² change a lot over 10 km (a city edge against
 * villages), so a median taken from far away says less about this plot than one from next door.
 */
export const RADIUS_CONFIDENCE: Record<number, number> = { 3: 1, 6: 0.75, 10: 0.5 };
/** Comparables are between 1/2 and 2 times the plot's area: price per m² falls as plots grow. */
export const AREA_RATIO = 2;
/** Below this share of the median the price is more likely a share, a typo or a different land type than a bargain. */
export const SUSPICIOUS_RATIO = 0.3;
export const SUSPICIOUS_CAP = 60;

const SIGNAL_POINTS: Record<DealSignal, number> = { price_drop: 5, below_sold: 6, zoning: 4, private: 3, utilities: 3, negotiable: 2, urgent: 2 };
const FLAG_POINTS: Record<DealFlag, number> = {
  share: 35,
  no_building: 30,
  lease: 30,
  no_access: 20,
  flood: 15,
  landslide: 15,
  power_line: 8,
  easement: 3,
  suspicious_price: 0,
};

const KM_PER_DEG_LAT = 111.32;

function median(sorted: number[]): number {
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Scores every active candidate against the median asking price per m² of comparable offers nearby:
 * 50 means "at the median", every percent below it adds a point (fewer when the comparables are far away),
 * signals add a few, red flags subtract.
 */
export function scoreDeals(candidates: readonly DealCandidate[], opts: ScoreOptions): Map<number, DealResult> {
  const out = new Map<number, DealResult>();
  const byBucket = new Map<PlotBucket, DealCandidate[]>();
  for (const c of candidates) {
    const arr = byBucket.get(c.bucket) ?? [];
    arr.push(c);
    byBucket.set(c.bucket, arr);
  }
  const maxRadius = RADII_KM[RADII_KM.length - 1]!;
  const maxDLat = maxRadius / KM_PER_DEG_LAT;

  for (const pool of byBucket.values()) {
    if (pool.length <= MIN_COMPARABLES) continue;
    for (const c of pool) {
      if (!c.isActive) continue;
      const near: { km: number; ppm2: number }[] = [];
      for (const o of pool) {
        if (o.id === c.id) continue;
        if (Math.abs(o.lat - c.lat) > maxDLat) continue;
        const ratio = o.areaM2 / c.areaM2;
        if (ratio > AREA_RATIO || ratio < 1 / AREA_RATIO) continue;
        const km = haversineKm(c.lat, c.lon, o.lat, o.lon);
        if (km <= maxRadius) near.push({ km, ppm2: o.price / o.areaM2 });
      }
      const radiusKm = RADII_KM.find((r) => near.filter((n) => n.km <= r).length >= MIN_COMPARABLES);
      if (radiusKm === undefined) continue;
      const prices = near.filter((n) => n.km <= radiusKm).map((n) => n.ppm2).sort((a, b) => a - b);
      const med = median(prices);
      const ppm2 = c.price / c.areaM2;
      // Rounded so that a small shift in the neighbourhood does not rewrite every row on each run.
      const pctBelow = Math.round((1 - ppm2 / med) * 100) / 100;

      const found = new Set<DealSignal>(c.textSignals);
      if (c.isPrivate === true) found.add("private");
      if (c.negotiable) found.add("negotiable");
      if (c.drop && c.drop.pct * 100 >= opts.minDropPct) found.add("price_drop");
      // Asking prices sit above sale prices, so an offer at or below what neighbours actually paid is rare and worth a bonus.
      const rcn = c.rcn ? { ...c.rcn, pctBelow: Math.round((1 - ppm2 / c.rcn.medianPpm2) * 100) / 100 } : null;
      if (rcn && rcn.pctBelow >= 0) found.add("below_sold");
      const signals = (Object.keys(SIGNAL_POINTS) as DealSignal[]).filter((s) => found.has(s));
      const flags = (Object.keys(FLAG_POINTS) as DealFlag[]).filter((f) => c.textFlags.includes(f));
      const suspicious = ppm2 < med * SUSPICIOUS_RATIO;
      if (suspicious) flags.push("suspicious_price");

      const bonus = signals.reduce((sum, s) => sum + SIGNAL_POINTS[s], 0);
      const penalty = flags.reduce((sum, f) => sum + FLAG_POINTS[f], 0);
      let score = Math.round(50 + 100 * pctBelow * (RADIUS_CONFIDENCE[radiusKm] ?? 1) + bonus - penalty);
      if (suspicious) score = Math.min(score, SUSPICIOUS_CAP);
      score = Math.max(0, Math.min(100, score));

      out.set(c.id, {
        score,
        deal: { bucket: c.bucket, medianPpm2: Math.round(med), comparables: prices.length, radiusKm, pctBelow, drop: c.drop, signals, flags, rcn },
      });
    }
  }
  return out;
}
