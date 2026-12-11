import { waitUntil } from "@vercel/functions";
import { createTickEndpoint } from "../api/tick-endpoint";
import { getDb } from "../db/client";
import { env } from "../env";
import { runScheduledTick } from "../jobs/tick";
import { createLogger } from "../logger";

// Vercel Node function behind /api/tick (through api/tick.mjs). An external pinger calls it every 10 minutes
// and the Vercel cron from vercel.json once a day; both send `Authorization: Bearer <CRON_SECRET>`. The tick
// itself runs after the 202 response, inside `waitUntil`.
export default {
  fetch: createTickEndpoint({
    cronSecret: env.cronSecret,
    waitUntil,
    log: createLogger({ mod: "tick" }),
    runTick: async () => {
      const handle = await getDb();
      return runScheduledTick({ db: handle.db, budgetMs: env.tickBudgetMs });
    },
  }),
};
