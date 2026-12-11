import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { PlotBucket, PriceDrop } from "../../shared/deals";
import type { Settings } from "../../shared/schemas";
import type { Db } from "../db/client";
import { logNotification } from "../db/queries/notifications";
import { properties, type PropertyRow } from "../db/schema";
import { loadDrops } from "../deals/drop";
import { alertFilters, propertyWhere } from "../filters/where";
import type { Logger } from "../logger";
import { formatDealAlert, formatDigest, formatSummary, type DealAlertReason } from "./format";
import type { Notifier } from "./types";

export const DIGEST_CHUNK = 10;
/** Above this many new offers in one run, send a single summary instead of a flood of digests. */
export const MAX_DETAILED = 40;
const MAX_AGE_DAYS = 3;
const UNKNOWN_LOCATION_GRACE_MS = 2 * 60 * 60 * 1000;
const MAX_PER_RUN = 200;

export interface NotifyOptions {
  settings: Settings;
  notifiers: Notifier[];
  appBaseUrl: string;
  runId: number | null;
  now: Date;
  log: Logger;
}

/** Sends digests for properties not yet notified that match the alert criteria; marks them notified on success. */
export async function notifyNewProperties(db: Db, opts: NotifyOptions): Promise<{ notified: number; messages: number }> {
  const configured = opts.notifiers.filter((n) => n.isConfigured());
  if (!opts.settings.alert.enabled || !opts.settings.alert.digest || configured.length === 0) return { notified: 0, messages: 0 };
  const where = and(
    propertyWhere(alertFilters(opts.settings), opts.settings.center, opts.now),
    isNull(properties.notifiedAt),
    eq(properties.hidden, false),
    eq(properties.isActive, true),
    gte(properties.firstSeenAt, new Date(opts.now.getTime() - MAX_AGE_DAYS * 86_400_000)),
    or(ne(properties.locationPrecision, "unknown"), lt(properties.firstSeenAt, new Date(opts.now.getTime() - UNKNOWN_LOCATION_GRACE_MS))),
  );
  const rows = await db.select().from(properties).where(where).orderBy(asc(properties.firstSeenAt)).limit(MAX_PER_RUN);
  if (rows.length === 0) return { notified: 0, messages: 0 };

  if (rows.length > MAX_DETAILED) {
    const text = formatSummary(rows.length, opts.appBaseUrl);
    const ids = rows.map((p) => p.id);
    let sent = false;
    for (const notifier of configured) {
      try {
        await notifier.send(text);
        sent = true;
        await logNotification(db, { channel: notifier.id, runId: opts.runId, propertyIds: ids, status: "sent", sentAt: opts.now });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        opts.log.error("notification failed", { notifier: notifier.id, error: message });
        await logNotification(db, { channel: notifier.id, runId: opts.runId, propertyIds: ids, status: "failed", error: message, sentAt: opts.now });
      }
    }
    if (sent) await db.update(properties).set({ notifiedAt: opts.now }).where(inArray(properties.id, ids));
    return { notified: sent ? ids.length : 0, messages: sent ? 1 : 0 };
  }

  const chunks: (typeof rows)[] = [];
  for (let i = 0; i < rows.length; i += DIGEST_CHUNK) chunks.push(rows.slice(i, i + DIGEST_CHUNK));
  const sentIds = new Set<number>();
  let messages = 0;
  for (const notifier of configured) {
    for (const [i, chunk] of chunks.entries()) {
      const text = formatDigest(chunk, {
        appBaseUrl: opts.appBaseUrl,
        center: opts.settings.center,
        total: rows.length,
        chunkIndex: i,
        chunkCount: chunks.length,
      });
      const ids = chunk.map((p) => p.id);
      try {
        await notifier.send(text);
        messages += 1;
        for (const id of ids) sentIds.add(id);
        await logNotification(db, { channel: notifier.id, runId: opts.runId, propertyIds: ids, status: "sent", sentAt: opts.now });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        opts.log.error("notification failed", { notifier: notifier.id, error: message });
        await logNotification(db, { channel: notifier.id, runId: opts.runId, propertyIds: ids, status: "failed", error: message, sentAt: opts.now });
        break; // keep the remaining properties unnotified for the next run
      }
    }
  }
  if (sentIds.size) {
    await db.update(properties).set({ notifiedAt: opts.now }).where(inArray(properties.id, [...sentIds]));
  }
  return { notified: sentIds.size, messages };
}

/** Only offers that appeared or got cheaper this recently are announced; older bargains wait in the UI. */
const DEAL_NEWS_DAYS = 3;
const MAX_DEAL_ALERTS = 10;
/** Land types deal alerts are sent for; other types are still scored and shown in the UI. */
const ALERT_BUCKETS: readonly PlotBucket[] = ["building"];

/**
 * One message per bargain: a building plot within the alert criteria whose deal score reaches the threshold
 * (when it is new, or again after a further price cut), and any price cut on a favorite.
 */
export async function notifyDeals(db: Db, opts: NotifyOptions): Promise<{ notified: number; messages: number }> {
  const configured = opts.notifiers.filter((n) => n.isConfigured());
  const cfg = opts.settings.alert;
  if (!cfg.enabled || !cfg.deals.enabled || configured.length === 0) return { notified: 0, messages: 0 };
  const since = opts.now.getTime() - DEAL_NEWS_DAYS * 86_400_000;
  const isNews = (drop: PriceDrop | null | undefined, p: PropertyRow): drop is PriceDrop => {
    if (!drop) return false;
    const at = new Date(drop.at).getTime();
    return at >= since && (!p.dealAlertedAt || at > p.dealAlertedAt.getTime());
  };

  const buckets = sql.join(ALERT_BUCKETS.map((b) => sql`${b}`), sql`, `);
  const hot = await db
    .select()
    .from(properties)
    .where(and(propertyWhere({ ...alertFilters(opts.settings), dealScoreMin: cfg.deals.minScore }, opts.settings.center, opts.now), sql`${properties.deal}->>'bucket' in (${buckets})`))
    .orderBy(desc(properties.dealScore))
    .limit(500);
  const favorites = await db.select().from(properties).where(and(eq(properties.favorite, true), eq(properties.isActive, true), eq(properties.hidden, false)));
  const favoriteDrops = await loadDrops(db, opts.now, favorites.map((p) => p.id));

  const alerts: { p: PropertyRow; reason: DealAlertReason; drop: PriceDrop | null }[] = [];
  const taken = new Set<number>();
  for (const p of hot) {
    const drop = p.deal?.drop ?? null;
    // A backfill creates its properties already marked as notified (same instant as createdAt): those are not news.
    const backfilled = p.notifiedAt !== null && p.notifiedAt.getTime() === p.createdAt.getTime();
    if (!p.dealAlertedAt && !backfilled && p.firstSeenAt.getTime() >= since) alerts.push({ p, reason: "new", drop });
    else if (isNews(drop, p) && drop.pct * 100 >= cfg.deals.priceDropPct) alerts.push({ p, reason: "drop", drop });
    else continue;
    taken.add(p.id);
  }
  for (const p of favorites) {
    const drop = favoriteDrops.get(p.id);
    if (!taken.has(p.id) && isNews(drop, p)) alerts.push({ p, reason: "favorite", drop });
  }

  let notified = 0;
  let messages = 0;
  for (const { p, reason, drop } of alerts.slice(0, MAX_DEAL_ALERTS)) {
    const text = formatDealAlert(p, reason, drop, { appBaseUrl: opts.appBaseUrl, center: opts.settings.center });
    let sent = false;
    for (const notifier of configured) {
      try {
        await notifier.send(text);
        sent = true;
        messages += 1;
        await logNotification(db, { channel: notifier.id, runId: opts.runId, propertyIds: [p.id], status: "sent", sentAt: opts.now });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        opts.log.error("deal notification failed", { notifier: notifier.id, error: message });
        await logNotification(db, { channel: notifier.id, runId: opts.runId, propertyIds: [p.id], status: "failed", error: message, sentAt: opts.now });
      }
    }
    if (!sent) break; // keep the rest for the next run
    notified += 1;
    await db.update(properties).set({ dealAlertedAt: opts.now, dealAlertedPrice: p.price }).where(eq(properties.id, p.id));
    // Announced here, so the "new offers" digest must not repeat it.
    await db.update(properties).set({ notifiedAt: opts.now }).where(and(eq(properties.id, p.id), isNull(properties.notifiedAt)));
  }
  return { notified, messages };
}
