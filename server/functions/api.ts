import type { Hono } from "hono";
import { createApp } from "../api/app";
import { getDb } from "../db/client";

let app: Hono | undefined;

// Vercel Node function (Web `fetch` export), reached through api/index.mjs. A rewritten request keeps its
// original URL, so the Hono routes match as they do in dev.
export default {
  async fetch(request: Request): Promise<Response> {
    const handle = await getDb();
    app ??= createApp({ db: handle.db, dbKind: handle.kind });
    return app.fetch(request);
  },
};
