import { puwg92ToWgs84 } from "../../shared/puwg92";

/** One parcel of one notarial transaction, as published by the RCN WFS layer `ms:dzialki`. */
export interface RcnParcel {
  transactionId: string;
  parcelId: string;
  soldAt: Date;
  /** `wolnyRynek`, `sprzedazPrzetargowa`, `sprzedazZBonifikata`, … */
  transactionType: string;
  /** Gross price of the whole transaction, which may cover several parcels. */
  price: number;
  /** Share of the property that changed hands, e.g. "1/1" or "1/2". */
  share: string;
  /** Land area of the whole property when the register gives it. */
  propertyAreaM2: number | null;
  parcelAreaM2: number | null;
  landUse: string | null;
  /** Designation in the local plan, several values joined with ";". */
  zoning: string | null;
  teryt: string | null;
  lat: number;
  lon: number;
}

const field = (xml: string, name: string): string | null => {
  const m = new RegExp(`<ms:${name}>([^<]*)</ms:${name}>`).exec(xml);
  const v = m?.[1]?.trim();
  return v ? v : null;
};
const numberField = (xml: string, name: string): number | null => {
  const v = field(xml, name);
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Mean of the outer ring's vertices (northing/easting pairs in EPSG:2180): close enough to place a parcel. */
function centroid(xml: string): { lat: number; lon: number } | null {
  const pos = /<gml:posList[^>]*>([^<]+)<\/gml:posList>/.exec(xml)?.[1];
  if (!pos) return null;
  const nums = pos.trim().split(/\s+/).map(Number);
  let northing = 0;
  let easting = 0;
  let n = 0;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    if (!Number.isFinite(nums[i]) || !Number.isFinite(nums[i + 1])) return null;
    northing += nums[i]!;
    easting += nums[i + 1]!;
    n += 1;
  }
  return n ? puwg92ToWgs84(northing / n, easting / n) : null;
}

/**
 * Parses a `GetFeature` response. `features` counts every member, also the ones skipped for missing data, because
 * paging goes by what the service returned.
 */
export function parseRcnParcels(xml: string): { parcels: RcnParcel[]; features: number } {
  const members = xml.match(/<ms:dzialki[\s>][\s\S]*?<\/ms:dzialki>/g) ?? [];
  const parcels: RcnParcel[] = [];
  for (const m of members) {
    const transactionId = field(m, "TRAN_LOKALNY_ID_IIP");
    const parcelId = field(m, "DZI_ID_DZIALKI");
    const price = numberField(m, "TRAN_CENA_BRUTTO");
    const date = /<ms:DOK_DATA[^>]*>\s*<gml:timePosition>([^<]+)<\/gml:timePosition>/.exec(m)?.[1];
    const soldAt = date ? new Date(date) : null;
    const where = centroid(m);
    if (!transactionId || !parcelId || price === null || !soldAt || Number.isNaN(soldAt.getTime()) || !where) continue;
    parcels.push({
      transactionId,
      parcelId,
      soldAt,
      transactionType: field(m, "TRAN_RODZAJ_TRANS") ?? "",
      price,
      share: field(m, "NIER_UDZIAL") ?? "",
      propertyAreaM2: numberField(m, "NIER_POW_GRUNTU"),
      parcelAreaM2: numberField(m, "DZI_POW_EWID"),
      landUse: field(m, "DZI_SPOSOB_UZYT"),
      zoning: field(m, "DZI_PRZEZN_WMPZP"),
      teryt: field(m, "TERYT"),
      lat: where.lat,
      lon: where.lon,
    });
  }
  return { parcels, features: members.length };
}
