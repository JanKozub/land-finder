import { randomUUID } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { sql } from "drizzle-orm";
import type { Source } from "../../shared/constants";
import type { Db } from "../db/client";
import { latestRunByMode, openJobsExist } from "../db/queries/jobs";
import { ensureSettings } from "../db/queries/settings";
import { createLogger, type Logger } from "../logger";
import type { Notifier } from "../notify/types";
import { rescoreDeals } from "../deals/rescore";
import { syncRcn, type RcnSyncResult } from "../rcn/sync";
import type { AdapterRegistry } from "../sources";
import { startRun } from "./plans";
import { runWorker, type WorkerSummary } from "./worker";

export interface TickResult {
  skipped: "disabled" | "inactive_hours" | null;
  started: string[];
  summary: WorkerSummary | null;
  /** Weekly download of land sale prices, done with whatever budget the worker left. */
  rcn?: RcnSyncResult | null;
}

export function isWithinActiveHours(now: Date, from: number, to: number, tz = "Europe/Warsaw"): boolean {
  const hour = new TZDate(now, tz).getHours();
  if (from === to) return true;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

export interface TickOptions {
  db: Db;
  budgetMs: number;
  now?: () => Date;
  log?: Logger;
  /** Test seams; production uses the registered adapters, the configured notifiers and WORKER_SOURCES. */
  adapters?: AdapterRegistry;
  notifiers?: Notifier[];
  sources?: Source[] | null;
  /** `false` skips the sale-price download (tests); an object swaps the HTTP fetch. */
  rcn?: false | { fetchPage?: (url: string) => Promise<string> };
}

/**
 * One scheduled tick: keep the DB awake, start due runs, then work for `budgetMs`. With automatic fetching off (or
 * outside the active hours) the tick does nothing at all: queued jobs wait for the next manual click or CLI run.
 */
export async function runScheduledTick(opts: TickOptions): Promise<TickResult> {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? createLogger({ mod: "tick" });
  const t = now();
  await opts.db.execute(sql`select 1`);
  const settings = await ensureSettings(opts.db);
  if (!settings.autoScrape.enabled) return { skipped: "disabled", started: [], summary: null };
  const { from, to } = settings.autoScrape.activeHours;
  if (!isWithinActiveHours(t, from, to)) return { skipped: "inactive_hours", started: [], summary: null };

  const started: string[] = [];
  if (!(await openJobsExist(opts.db))) {
    const lastIncremental = await latestRunByMode(opts.db, "incremental");
    const intervalMs = settings.autoScrape.intervalMin * 60_000;
    const incrementalDue = !lastIncremental || t.getTime() - lastIncremental.startedAt.getTime() >= intervalMs - 60_000;
    if (incrementalDue) {
      const r = await startRun(opts.db, { mode: "incremental", trigger: "schedule", settings, now: t, adapters: opts.adapters });
      if (r.ok) started.push("incremental");
    } else {
      const lastSweep = await latestRunByMode(opts.db, "sweep");
      const sweepMs = settings.autoScrape.sweepEveryDays * 86_400_000;
      if (!lastSweep || t.getTime() - lastSweep.startedAt.getTime() >= sweepMs) {
        const r = await startRun(opts.db, { mode: "sweep", trigger: "schedule", settings, now: t, adapters: opts.adapters });
        if (r.ok) started.push("sweep");
      }
    }
  }
  // A fresh holder per invocation: the lease is re-entrant for its holder, so two overlapping ticks sharing one
  // name would both pass the lock and requeue each other's running jobs.
  const summary = await runWorker({
    db: opts.db,
    budgetMs: opts.budgetMs,
    holder: `tick-${randomUUID().slice(0, 8)}`,
    now,
    log,
    adapters: opts.adapters,
    notifiers: opts.notifiers,
    sources: opts.sources,
  });
  let rcn: RcnSyncResult | null = null;
  if (opts.rcn !== false) {
    try {
      rcn = await syncRcn(opts.db, {
        area: settings.area,
        now,
        remainingMs: () => opts.budgetMs - (now().getTime() - t.getTime()),
        fetchPage: opts.rcn?.fetchPage,
        log,
      });
      if (rcn.status === "done") await rescoreDeals(opts.db, { now: now(), minDropPct: settings.alert.deals.priceDropPct });
    } catch (err) {
      log.warn("rcn sync failed", { error: err instanceof Error ? err.message : String(err) });
    }
  }
  log.info("tick finished", { started, summary, rcn });
  return { skipped: null, started, summary, rcn };
}
