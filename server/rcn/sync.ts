import { eq, gte, lt, sql } from "drizzle-orm";
import type { Area } from "../../shared/area";
import type { Db } from "../db/client";
import { rcnParcels, rcnSales, rcnSync } from "../db/schema";
import { env } from "../env";
import type { Logger } from "../logger";
import { parseRcnParcels } from "./parse";
import { aggregateTransactions, RCN_MAX_AGE_MONTHS, type RcnTransaction } from "./transactions";
import { RCN_PAGE_SIZE, rcnParcelsUrl } from "./wfs-url";

/** How far back sales are downloaded (scoring looks at the last RCN_MAX_AGE_MONTHS of them). */
export const RCN_HISTORY_MONTHS = 36;
/** The register changes slowly; one full download a week is plenty. */
export const RCN_REFRESH_DAYS = 7;
/** A page is about 3 MB and takes a few seconds to fetch and store; with less budget left no new page is started. */
const PAGE_BUDGET_MS = 12_000;
/** Stay well under one request per second against the public service. */
const PAGE_PAUSE_MS = 1500;
const INSERT_CHUNK = 500;

export interface RcnSyncOptions {
  area: Area;
  now?: () => Date;
  remainingMs: () => number;
  /** Start a new download even when the last one is recent. */
  force?: boolean;
  fetchPage?: (url: string) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  log?: Logger;
}

export interface RcnSyncResult {
  /** `fresh`: nothing to do yet; `paused`: budget spent, the cursor is saved; `done`: download complete. */
  status: "fresh" | "paused" | "done";
  pages: number;
  parcels: number;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": env.userAgent, Accept: "application/xml,text/xml" }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`RCN responded with HTTP ${res.status}`);
  return res.text();
}

const monthsBefore = (d: Date, months: number): Date => {
  const out = new Date(d);
  out.setMonth(out.getMonth() - months);
  return out;
};

/**
 * Downloads the land sales inside the search area page by page. Resumable: the cursor is stored after every page,
 * so an invocation with a short budget continues where the previous one stopped.
 */
export async function syncRcn(db: Db, opts: RcnSyncOptions): Promise<RcnSyncResult> {
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fetchPage = opts.fetchPage ?? fetchText;
  const areaKey = [opts.area.south, opts.area.west, opts.area.north, opts.area.east].map((v) => v.toFixed(4)).join(",");
  const result: RcnSyncResult = { status: "paused", pages: 0, parcels: 0 };

  let [state] = await db.select().from(rcnSync).where(eq(rcnSync.id, 1));
  const sameArea = state?.areaKey === areaKey;
  if (state && sameArea && state.finishedAt && !opts.force && now().getTime() - state.finishedAt.getTime() < RCN_REFRESH_DAYS * 86_400_000) {
    return { ...result, status: "fresh" };
  }
  if (opts.remainingMs() <= PAGE_BUDGET_MS) return result;
  if (!state || !sameArea || state.finishedAt || !state.startedAt) {
    const fresh = { id: 1, areaKey, cursor: 0, startedAt: now(), finishedAt: null };
    await db.insert(rcnSync).values(fresh).onConflictDoUpdate({ target: rcnSync.id, set: fresh });
    state = fresh;
  }
  const startedAt = state.startedAt!;
  const since = monthsBefore(startedAt, RCN_HISTORY_MONTHS);
  let cursor = state.cursor;

  while (opts.remainingMs() > PAGE_BUDGET_MS) {
    const xml = await fetchPage(rcnParcelsUrl({ area: opts.area, since, startIndex: cursor }));
    if (xml.includes("ExceptionReport")) throw new Error(`RCN returned an exception: ${xml.slice(0, 300)}`);
    const { parcels, features } = parseRcnParcels(xml);
    const fetchedAt = now();
    // One statement cannot touch a row twice, and the service does repeat parcels within a page.
    const unique = [...new Map(parcels.map((p) => [`${p.transactionId}|${p.parcelId}`, p])).values()];
    for (let i = 0; i < unique.length; i += INSERT_CHUNK) {
      await db
        .insert(rcnParcels)
        .values(unique.slice(i, i + INSERT_CHUNK).map((p) => ({ ...p, fetchedAt })))
        .onConflictDoUpdate({
          target: [rcnParcels.transactionId, rcnParcels.parcelId],
          set: {
            soldAt: sql`excluded.sold_at`,
            transactionType: sql`excluded.transaction_type`,
            price: sql`excluded.price`,
            share: sql`excluded.share`,
            propertyAreaM2: sql`excluded.property_area_m2`,
            parcelAreaM2: sql`excluded.parcel_area_m2`,
            landUse: sql`excluded.land_use`,
            zoning: sql`excluded.zoning`,
            teryt: sql`excluded.teryt`,
            lat: sql`excluded.lat`,
            lon: sql`excluded.lon`,
            fetchedAt: sql`excluded.fetched_at`,
          },
        });
    }
    cursor += features;
    result.pages += 1;
    result.parcels += unique.length;
    if (features < RCN_PAGE_SIZE) {
      // Rows this download did not see again are outside the area or the time window now.
      await db.delete(rcnParcels).where(lt(rcnParcels.fetchedAt, startedAt));
      await rebuildRcnSales(db);
      await db.update(rcnSync).set({ cursor, finishedAt: now() }).where(eq(rcnSync.id, 1));
      opts.log?.info("rcn sync finished", { pages: result.pages, parcels: result.parcels, cursor });
      return { ...result, status: "done" };
    }
    await db.update(rcnSync).set({ cursor }).where(eq(rcnSync.id, 1));
    await sleep(PAGE_PAUSE_MS);
  }
  opts.log?.info("rcn sync paused", { pages: result.pages, parcels: result.parcels, cursor });
  return result;
}

/** Folds the downloaded parcels into `rcn_sales`, the compact table scoring reads; run once per finished download. */
export async function rebuildRcnSales(db: Db): Promise<number> {
  const sales = aggregateTransactions(await db.select().from(rcnParcels));
  await db.delete(rcnSales);
  for (let i = 0; i < sales.length; i += INSERT_CHUNK) await db.insert(rcnSales).values(sales.slice(i, i + INSERT_CHUNK));
  return sales.length;
}

let salesCache: { key: string; sales: RcnTransaction[] } | null = null;

/**
 * Usable land sales recent enough to benchmark against. They only change when a download finishes, so a warm
 * process keeps them in memory and each rescoring pass costs one tiny query instead of the whole table.
 */
export async function loadRcnTransactions(db: Db, now: Date): Promise<RcnTransaction[]> {
  const [state] = await db.select({ finishedAt: rcnSync.finishedAt, cursor: rcnSync.cursor }).from(rcnSync).where(eq(rcnSync.id, 1));
  const since = monthsBefore(now, RCN_MAX_AGE_MONTHS);
  const key = `${state?.finishedAt?.toISOString() ?? "never"}:${state?.cursor ?? 0}:${since.toISOString().slice(0, 10)}`;
  if (salesCache?.key !== key) salesCache = { key, sales: await db.select().from(rcnSales).where(gte(rcnSales.soldAt, since)) };
  return salesCache.sales;
}
