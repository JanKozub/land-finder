/** Deal-scoring vocabulary shared by the server (scoring, Telegram) and the UI. */

export const PLOT_BUCKETS = ["building", "agricultural", "recreational", "forest", "other"] as const;
export type PlotBucket = (typeof PLOT_BUCKETS)[number];

export const DEAL_SIGNALS = ["price_drop", "below_sold", "private", "negotiable", "utilities", "zoning", "urgent"] as const;
export type DealSignal = (typeof DEAL_SIGNALS)[number];

export const DEAL_FLAGS = [
  "share",
  "no_building",
  "no_access",
  "lease",
  "flood",
  "landslide",
  "power_line",
  "easement",
  "suspicious_price",
] as const;
export type DealFlag = (typeof DEAL_FLAGS)[number];

export interface PriceDrop {
  /** Fraction of the previous price, e.g. 0.08 for −8 %. */
  pct: number;
  from: number;
  to: number;
  at: string;
}

/** What the title and description of one listing say, cached next to the listing with a hash of that text. */
export interface DealTextHints {
  h: string;
  signals: DealSignal[];
  flags: DealFlag[];
}

/** Median price per m² of comparable land actually sold nearby (RCN, the public register of transaction prices). */
export interface RcnBenchmark {
  medianPpm2: number;
  comparables: number;
  radiusKm: number;
  /** How many months back the sales reach. */
  months: number;
}

/** Why a property got its score; stored on the property and shown in the UI and in alerts. */
export interface DealBreakdown {
  bucket: PlotBucket;
  /** Median asking price per m² of the comparable offers. */
  medianPpm2: number;
  comparables: number;
  radiusKm: number;
  /** Fraction below the median (negative when above). */
  pctBelow: number;
  drop: PriceDrop | null;
  signals: DealSignal[];
  flags: DealFlag[];
  /** Against real sale prices; absent when too few comparable sales are known. */
  rcn?: (RcnBenchmark & { pctBelow: number }) | null;
}

export const PLOT_BUCKET_LABEL: Record<PlotBucket, string> = {
  building: "budowlana",
  agricultural: "rolna",
  recreational: "rekreacyjna",
  forest: "leśna",
  other: "inna / nieokreślona",
};

export const DEAL_SIGNAL_LABEL: Record<DealSignal, string> = {
  price_drop: "obniżka ceny",
  below_sold: "poniżej cen transakcyjnych",
  private: "bez pośrednika",
  negotiable: "cena do negocjacji",
  utilities: "media",
  zoning: "MPZP / WZ",
  urgent: "pilna sprzedaż",
};

export const DEAL_FLAG_LABEL: Record<DealFlag, string> = {
  share: "udział / współwłasność",
  no_building: "bez możliwości zabudowy",
  no_access: "brak dojazdu",
  lease: "dzierżawa",
  flood: "teren zalewowy",
  landslide: "osuwisko",
  power_line: "linia energetyczna",
  easement: "służebność",
  suspicious_price: "podejrzanie niska cena",
};

/** "−23 %" for 0.23 below the median, "+5 %" for 0.05 above. */
export function formatPctBelow(pctBelow: number): string {
  const pct = Math.round(Math.abs(pctBelow) * 100);
  return `${pctBelow >= 0 ? "−" : "+"}${pct} %`;
}
