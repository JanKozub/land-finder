import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { PriceDrop } from "../../shared/deals";
import type { Db } from "../db/client";
import { listings, priceHistory } from "../db/schema";

/** A price cut older than this no longer counts as news. */
export const DROP_MAX_AGE_DAYS = 30;

/** The latest price change of one listing when it is a recent decrease, else null. `history` is oldest first. */
export function latestDrop(history: readonly { price: number; observedAt: Date }[], now: Date): PriceDrop | null {
  const changes = history.filter((h, i) => i === 0 || h.price !== history[i - 1]!.price);
  if (changes.length < 2) return null;
  const last = changes[changes.length - 1]!;
  const prev = changes[changes.length - 2]!;
  if (prev.price <= 0 || last.price >= prev.price) return null;
  if (now.getTime() - last.observedAt.getTime() > DROP_MAX_AGE_DAYS * 86_400_000) return null;
  return { pct: Math.round((1 - last.price / prev.price) * 1000) / 1000, from: prev.price, to: last.price, at: last.observedAt.toISOString() };
}

/** The biggest recent price cut among each property's active listings; `propertyIds` narrows the lookup. */
export async function loadDrops(db: Db, now: Date, propertyIds?: readonly number[]): Promise<Map<number, PriceDrop>> {
  const out = new Map<number, PriceDrop>();
  if (propertyIds && propertyIds.length === 0) return out;
  const changed = db.select({ id: priceHistory.listingId }).from(priceHistory).groupBy(priceHistory.listingId).having(sql`count(*) > 1`);
  const rows = await db
    .select({ propertyId: listings.propertyId, listingId: priceHistory.listingId, price: priceHistory.price, observedAt: priceHistory.observedAt })
    .from(priceHistory)
    .innerJoin(listings, eq(listings.id, priceHistory.listingId))
    .where(
      and(
        eq(listings.isActive, true),
        eq(listings.ignored, false),
        isNotNull(listings.propertyId),
        inArray(priceHistory.listingId, changed),
        propertyIds ? inArray(listings.propertyId, [...propertyIds]) : undefined,
      ),
    )
    .orderBy(asc(priceHistory.observedAt), asc(priceHistory.id));

  const byListing = new Map<number, { propertyId: number; history: { price: number; observedAt: Date }[] }>();
  for (const r of rows) {
    const entry = byListing.get(r.listingId) ?? { propertyId: r.propertyId!, history: [] };
    entry.history.push({ price: r.price, observedAt: r.observedAt });
    byListing.set(r.listingId, entry);
  }
  for (const { propertyId, history } of byListing.values()) {
    const drop = latestDrop(history, now);
    if (drop && drop.pct > (out.get(propertyId)?.pct ?? 0)) out.set(propertyId, drop);
  }
  return out;
}
