import { createHash } from "node:crypto";
import { and, eq, gt, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { DealFlag, DealSignal, DealTextHints } from "../../shared/deals";
import type { Db } from "../db/client";
import { listings, properties } from "../db/schema";
import { loadRcnTransactions } from "../rcn/sync";
import { rcnBenchmark } from "../rcn/transactions";
import { loadDrops } from "./drop";
import { foldText, plotBucket, textFlags, textSignals } from "./flags";
import { scoreDeals, type DealCandidate } from "./score";

/** Offers that disappeared within this window still count as comparables. */
const COMPARABLE_MAX_AGE_DAYS = 365;
const UPDATE_CHUNK = 200;
const TEXT_CHUNK = 1000;

export interface RescoreOptions {
  now: Date;
  minDropPct: number;
}

export interface RescoreResult {
  scored: number;
  updated: number;
  cleared: number;
}

const md5 = (s: string): string => createHash("md5").update(s).digest("hex");

/**
 * Reads what the listings' texts say (media, WZ, shares, flood risk…) without transferring the texts: the hints are
 * cached on each listing together with an md5 of its title and description, and only listings whose text changed
 * are read in full and re-examined. Descriptions are the bulk of the table, and this pass runs after every scan.
 */
async function loadTextHints(db: Db): Promise<Map<number, { plotTypes: (string | null)[]; negotiable: boolean; signals: Set<DealSignal>; flags: Set<DealFlag> }>> {
  const textOf = sql<string>`${listings.title} || ' ' || coalesce(${listings.descriptionExcerpt}, '')`;
  const rows = await db
    .select({
      id: listings.id,
      propertyId: listings.propertyId,
      plotType: listings.plotType,
      negotiable: listings.priceNegotiable,
      hints: listings.dealHints,
      hash: sql<string>`md5(${textOf})`,
    })
    .from(listings)
    .where(and(eq(listings.kind, "plot"), eq(listings.ignored, false), isNotNull(listings.propertyId)));

  const stale = rows.filter((r) => r.hints?.h !== r.hash);
  const fresh = new Map<number, DealTextHints>();
  for (let i = 0; i < stale.length; i += TEXT_CHUNK) {
    const ids = stale.slice(i, i + TEXT_CHUNK).map((r) => r.id);
    const texts = await db.select({ id: listings.id, text: textOf, hash: sql<string>`md5(${textOf})` }).from(listings).where(inArray(listings.id, ids));
    for (const t of texts) {
      const folded = foldText(t.text);
      fresh.set(t.id, { h: t.hash, signals: textSignals(folded), flags: textFlags(folded) });
    }
  }
  const updates = [...fresh];
  for (let i = 0; i < updates.length; i += UPDATE_CHUNK) {
    const values = sql.join(
      updates.slice(i, i + UPDATE_CHUNK).map(([id, hints]) => sql`(${id}::bigint, ${JSON.stringify(hints)}::jsonb)`),
      sql`, `,
    );
    await db.execute(sql`update listings as l set deal_hints = v.hints from (values ${values}) as v(id, hints) where l.id = v.id`);
  }

  const byProperty = new Map<number, { plotTypes: (string | null)[]; negotiable: boolean; signals: Set<DealSignal>; flags: Set<DealFlag> }>();
  for (const r of rows) {
    const entry = byProperty.get(r.propertyId!) ?? { plotTypes: [], negotiable: false, signals: new Set(), flags: new Set() };
    const hints = fresh.get(r.id) ?? r.hints;
    entry.plotTypes.push(r.plotType);
    entry.negotiable ||= r.negotiable;
    for (const s of hints?.signals ?? []) entry.signals.add(s);
    for (const f of hints?.flags ?? []) entry.flags.add(f);
    byProperty.set(r.propertyId!, entry);
  }
  return byProperty;
}

/**
 * Recomputes the deal score of every plot in one pass (the whole table fits in memory) and writes only the rows
 * that changed. Idempotent: skipping a run just leaves the scores a little stale.
 */
export async function rescoreDeals(db: Db, opts: RescoreOptions): Promise<RescoreResult> {
  const since = new Date(opts.now.getTime() - COMPARABLE_MAX_AGE_DAYS * 86_400_000);
  const props = await db
    .select({
      id: properties.id,
      lat: properties.lat,
      lon: properties.lon,
      areaM2: properties.areaM2,
      price: properties.price,
      isActive: properties.isActive,
      isPrivate: properties.isPrivate,
      title: properties.title,
      dealScore: properties.dealScore,
      dealHash: properties.dealHash,
    })
    .from(properties)
    .where(
      and(
        eq(properties.kind, "plot"),
        eq(properties.ignored, false),
        gt(properties.price, 0),
        gt(properties.areaM2, 0),
        isNotNull(properties.lat),
        isNotNull(properties.lon),
        or(eq(properties.isActive, true), gte(properties.lastSeenAt, since)),
      ),
    );
  const hints = await loadTextHints(db);
  const drops = await loadDrops(db, opts.now);
  const sales = await loadRcnTransactions(db, opts.now);

  const candidates: DealCandidate[] = props.map((p) => {
    const own = hints.get(p.id);
    const bucket = plotBucket(own?.plotTypes ?? [], p.title);
    return {
      id: p.id,
      lat: p.lat!,
      lon: p.lon!,
      areaM2: p.areaM2!,
      price: p.price!,
      isActive: p.isActive,
      isPrivate: p.isPrivate,
      bucket,
      negotiable: own?.negotiable ?? false,
      textSignals: [...(own?.signals ?? [])],
      textFlags: [...(own?.flags ?? [])],
      drop: p.isActive ? (drops.get(p.id) ?? null) : null,
      rcn: p.isActive && sales.length ? rcnBenchmark({ lat: p.lat!, lon: p.lon!, areaM2: p.areaM2!, bucket }, sales, opts.now) : null,
    };
  });
  const results = scoreDeals(candidates, { minDropPct: opts.minDropPct });

  const changed: { id: number; score: number; deal: string; hash: string }[] = [];
  for (const p of props) {
    const r = results.get(p.id);
    if (!r) continue;
    const deal = JSON.stringify(r.deal);
    const hash = md5(deal);
    if (p.dealScore !== r.score || p.dealHash !== hash) changed.push({ id: p.id, score: r.score, deal, hash });
  }
  for (let i = 0; i < changed.length; i += UPDATE_CHUNK) {
    const values = sql.join(
      changed.slice(i, i + UPDATE_CHUNK).map((c) => sql`(${c.id}::bigint, ${c.score}::real, ${c.deal}::jsonb, ${c.hash}::text)`),
      sql`, `,
    );
    await db.execute(
      sql`update properties as p set deal_score = v.score, deal = v.deal, deal_hash = v.hash from (values ${values}) as v(id, score, deal, hash) where p.id = v.id`,
    );
  }

  // Anything scored earlier that no longer qualifies (expired, ignored, lost its comparables) loses its score.
  const scoredBefore = await db.select({ id: properties.id }).from(properties).where(isNotNull(properties.dealScore));
  const stale = scoredBefore.map((r) => r.id).filter((id) => !results.has(id));
  for (let i = 0; i < stale.length; i += 1000) {
    await db.update(properties).set({ dealScore: null, deal: null, dealHash: null }).where(inArray(properties.id, stale.slice(i, i + 1000)));
  }
  return { scored: results.size, updated: changed.length, cleared: stale.length };
}
