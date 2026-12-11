import { parseArgs } from "node:util";
import { createDb } from "../server/db/client";
import { ensureSettings } from "../server/db/queries/settings";
import { rescoreDeals } from "../server/deals/rescore";
import { env } from "../server/env";
import { createLogger } from "../server/logger";
import { loadRcnTransactions, syncRcn } from "../server/rcn/sync";

/**
 * Downloads land sale prices (RCN) for the search area and refreshes the deal scores:
 * `pnpm rcn:fetch [--database-url <url>]`. The scheduled tick does the same once a week.
 */
async function main() {
  const { values } = parseArgs({ options: { "database-url": { type: "string" } } });
  const log = createLogger({ mod: "rcn" });
  const handle = await createDb(values["database-url"] ?? env.databaseUrl);
  try {
    const settings = await ensureSettings(handle.db);
    const res = await syncRcn(handle.db, { area: settings.area, remainingMs: () => Number.POSITIVE_INFINITY, force: true, log });
    const transactions = await loadRcnTransactions(handle.db, new Date());
    console.log(`RCN: ${res.pages} pages, ${res.parcels} parcels stored; ${transactions.length} usable sales in the last 24 months.`);
    const scored = await rescoreDeals(handle.db, { now: new Date(), minDropPct: settings.alert.deals.priceDropPct });
    console.log(`Deal scores: ${scored.scored} scored, ${scored.updated} updated, ${scored.cleared} cleared.`);
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
