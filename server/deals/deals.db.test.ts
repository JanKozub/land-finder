import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, FilterSchema } from "../../shared/schemas";
import { createTestDb } from "../../tests/helpers/pglite-db";
import type { DbHandle } from "../db/client";
import { listProperties } from "../db/queries/properties";
import { listings, priceHistory, properties } from "../db/schema";
import { silentLogger } from "../logger";
import { notifyDeals } from "../notify/run-notifications";
import type { Notifier } from "../notify/types";
import { rescoreDeals } from "./rescore";

let handle: DbHandle;
beforeAll(async () => {
  handle = await createTestDb();
});
afterAll(async () => handle.close());

const now = new Date("2026-12-11T12:00:00Z");
const later = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

function plot(i: number, o: Partial<typeof properties.$inferInsert> = {}): typeof properties.$inferInsert {
  const url = `https://www.otodom.pl/pl/oferta/plot-ID${i}`;
  return {
    kind: "plot",
    lat: 49.98 + i * 0.001,
    lon: 20.05,
    locationPrecision: "exact",
    areaM2: 1000,
    price: 300_000,
    pricePerM2: 300,
    title: `Działka budowlana nr ${i}`,
    sources: ["otodom"],
    primaryUrl: url,
    links: [{ source: "otodom", url, active: true }],
    firstSeenAt: now,
    lastSeenAt: now,
    ...o,
  };
}

function collector() {
  const sent: string[] = [];
  const notifier: Notifier = { id: "fake", isConfigured: () => true, send: async (t) => void sent.push(t) };
  const opts = (at: Date) => ({ settings: DEFAULT_SETTINGS, notifiers: [notifier], appBaseUrl: "https://app.example", runId: null, now: at, log: silentLogger });
  return { sent, opts };
}

describe("deal scores in the database", () => {
  let cheapId: number;

  it("scores plots, stores the breakdown and rewrites only what changed", async () => {
    const { db } = handle;
    await db.insert(properties).values(Array.from({ length: 8 }, (_, i) => plot(i + 1)));
    const [cheap] = await db.insert(properties).values(plot(9, { price: 210_000, pricePerM2: 210 })).returning();
    cheapId = cheap!.id;

    expect(await rescoreDeals(db, { now, minDropPct: 5 })).toEqual({ scored: 9, updated: 9, cleared: 0 });
    const [row] = await db.select().from(properties).where(eq(properties.id, cheapId));
    expect(row!.dealScore).toBe(80);
    expect(row!.deal).toMatchObject({ bucket: "building", medianPpm2: 300, comparables: 8, radiusKm: 3, pctBelow: 0.3, drop: null });
    expect(await rescoreDeals(db, { now, minDropPct: 5 })).toEqual({ scored: 9, updated: 0, cleared: 0 });

    const top = await listProperties(db, FilterSchema.parse({ dealScoreMin: 70 }), DEFAULT_SETTINGS, now);
    expect(top.map((p) => p.id)).toEqual([cheapId]);
    expect(top[0]!.deal?.pctBelow).toBe(0.3);
  });

  it("announces a new bargain once, then again after a further price cut", async () => {
    const { db } = handle;
    const { sent, opts } = collector();
    expect(await notifyDeals(db, opts(now))).toEqual({ notified: 1, messages: 1 });
    expect(sent[0]).toContain("🔥 <b>Okazja 80/100</b>");
    expect(sent[0]).toContain("−30 % wobec mediany 300 zł/m² (8 ofert w promieniu 3 km)");
    expect(sent[0]).toContain("Działka budowlana nr 9");
    expect((await notifyDeals(db, opts(later(1)))).notified).toBe(0);
    const [alerted] = await db.select().from(properties).where(eq(properties.id, cheapId));
    expect(alerted).toMatchObject({ dealAlertedPrice: 210_000, notifiedAt: now });

    const [listing] = await db
      .insert(listings)
      .values({ source: "otodom", sourceId: "ID9", propertyId: cheapId, url: "https://www.otodom.pl/pl/oferta/plot-ID9", title: "Działka budowlana nr 9", kind: "plot", price: 189_000 })
      .returning();
    await db.insert(priceHistory).values([
      { listingId: listing!.id, price: 210_000, observedAt: now },
      { listingId: listing!.id, price: 189_000, observedAt: later(2) },
    ]);
    await db.update(properties).set({ price: 189_000, pricePerM2: 189 }).where(eq(properties.id, cheapId));
    await rescoreDeals(db, { now: later(3), minDropPct: 5 });

    expect((await notifyDeals(db, opts(later(3)))).notified).toBe(1);
    expect(sent[1]).toContain("po obniżce ceny");
    expect(sent[1]).toContain("📉 Obniżka −10 % (210 000 zł → 189 000 zł)");
    expect((await notifyDeals(db, opts(later(4)))).notified).toBe(0);
  });

  it("stays quiet about bargains that came in with a backfill", async () => {
    const { db } = handle;
    const [old] = await db.insert(properties).values(plot(7, { price: 200_000, pricePerM2: 200, lat: 49.9805, notifiedAt: now, createdAt: now })).returning();
    await rescoreDeals(db, { now: later(3), minDropPct: 5 });
    const { sent, opts } = collector();
    expect((await notifyDeals(db, opts(later(3)))).notified).toBe(0);
    expect(sent).toHaveLength(0);
    await db.delete(properties).where(eq(properties.id, old!.id));
    await rescoreDeals(db, { now: later(3), minDropPct: 5 });
  });

  it("announces a price cut on a favorite that has no score", async () => {
    const { db } = handle;
    const [house] = await db.insert(properties).values(plot(50, { kind: "house", title: "Dom do remontu", price: 380_000, favorite: true, lat: 50.3 })).returning();
    const [listing] = await db
      .insert(listings)
      .values({ source: "olx", sourceId: "H1", propertyId: house!.id, url: "https://www.olx.pl/d/oferta/dom-H1.html", title: "Dom do remontu", kind: "house", price: 380_000 })
      .returning();
    await db.insert(priceHistory).values([
      { listingId: listing!.id, price: 400_000, observedAt: now },
      { listingId: listing!.id, price: 380_000, observedAt: later(5) },
    ]);
    const { sent, opts } = collector();
    expect((await notifyDeals(db, opts(later(6)))).notified).toBe(1);
    expect(sent[0]).toContain("Obniżka ceny ulubionej oferty");
    expect(sent[0]).toContain("−5 % (400 000 zł → 380 000 zł)");
    expect((await notifyDeals(db, opts(later(7)))).notified).toBe(0);
  });

  it("clears the score of an offer that expired", async () => {
    const { db } = handle;
    await db.update(properties).set({ isActive: false }).where(eq(properties.id, cheapId));
    const res = await rescoreDeals(db, { now: later(8), minDropPct: 5 });
    expect(res.cleared).toBe(1);
    const [row] = await db.select().from(properties).where(eq(properties.id, cheapId));
    expect(row).toMatchObject({ dealScore: null, deal: null });
  });
});
