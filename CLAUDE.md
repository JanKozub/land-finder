# Land Finder — conventions

- Code, identifiers and comments in **English**; all UI copy in **Polish** (`src/i18n/pl.ts` + inline strings).
- Layers: `shared/` (zod schemas, constants shared by client and server) · `server/` (Node only: db, sources,
  dedup, jobs, notify, api) · `server/functions/` (thin Vercel entrypoints) · `src/` (Vite React SPA) ·
  `scripts/` (CLI).
- Vercel functions: `api/*.mjs` are stubs that re-export `api/_build/*.mjs`, which `pnpm build:functions` (esbuild;
  run by Vercel as `vercel-build`) bundles from `server/functions/*.ts`. Vercel does not bundle function files and
  this ESM code imports without file extensions, so never import `server/` from `api/` directly.
- Database: Drizzle schema in `server/db/schema.ts`; after changing it run `pnpm db:generate` and commit the SQL in
  `drizzle/`. Never edit generated migrations by hand. Local dev DB is PGlite (`pglite://.data/dev`), production is
  Supabase via the transaction pooler (`prepare: false`).
- Scraping must stay polite: OLX only `User-Agent` + `Accept` headers, ≥2 s between requests, ≤20 per 10 min; never
  add `Origin`/`sec-ch-ua` headers (triggers 403). Every parsed listing must carry an absolute `url`.
- Worker invocations must finish within `SCRAPE_STEP_BUDGET_MS` (default 8 s): any new job type needs a cursor and
  must return `paused` when `remainingMs()` is low. The scheduled tick (`GET /api/tick`) answers 202 and works in
  `waitUntil` for `SCRAPE_TICK_BUDGET_MS` (240 s on Vercel, whose function limit is 300 s).
- The search area is the rectangle `settings.area`; `center`/`radiusKm` are derived (normalizeSettings), portal
  radii/gmina lists are derived on the settings page (`shared/area.ts`), and list/enrich jobs drop coordinates outside it.
- Sources: one folder per portal under `server/sources/<portal>/` (`search-url.ts`, `parse-*.ts`, `adapter.ts`),
  registered in `server/sources/index.ts`; portal settings use `PortalSettingsSchema` (location token + radius) with
  per-portal hints in `src/i18n/pl.ts`. Pure parsers get fixture tests; record/trim fixtures with
  `pnpm fixtures:record <portal>` (`scripts/lib/trim-fixtures.ts`), never commit full pages.
- Deals: scoring is pure code in `server/deals/` (`score.ts`, `flags.ts`), run over all plots by `rescore.ts` after every
  finished run; vocabulary and Polish labels live in `shared/deals.ts`. Scores compare asking prices within one land
  type ("bucket"); alerts go out only for `ALERT_BUCKETS` (building plots). Real sale prices come from the public RCN
  register (`server/rcn/`, WFS queried in EPSG:2180 northing-first, ≥1.5 s between pages; `pnpm rcn:fetch`, weekly in the tick).
- Tests: vitest; parsers use fixtures in `tests/fixtures`; DB/API tests use PGlite in memory (`tests/helpers/pglite-db.ts`).
  Run `pnpm typecheck && pnpm test` before finishing a change.
- Hosting: Vercel Hobby (`vercel.json`: site, `/api/*` function, tick function, one daily cron as a safety net). An
  external pinger (cron-job.org) calls `/api/tick` every 10 min with `Authorization: Bearer $CRON_SECRET`, because
  Hobby cron runs at most once a day. Every build runs `pnpm db:migrate`.
- Deploys: prefer preview deploys; never deploy or enable auto-merge without being asked.
