import { createHash, timingSafeEqual } from "node:crypto";
import type { Logger } from "../logger";

export interface TickEndpointDeps {
  /** Shared secret of the callers; while it is empty every request is rejected. */
  cronSecret: string;
  /** One scheduled tick: start due runs, then work until the tick budget is used up. */
  runTick: () => Promise<unknown>;
  /** Keeps the invocation alive after the response was sent (`waitUntil` from `@vercel/functions`). */
  waitUntil: (work: Promise<unknown>) => void;
  log: Logger;
}

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Compares digests so the check takes the same time whatever the header holds. */
function isAuthorized(header: string | null, secret: string): boolean {
  if (!secret || !header) return false;
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

/**
 * Handler of the public tick URL. It answers 202 at once and runs the tick in the background, because the
 * external pinger gives up after 30 s and switches off jobs that keep failing. Overlapping ticks are harmless:
 * the worker lease lets only one of them work.
 */
export function createTickEndpoint(deps: TickEndpointDeps): (request: Request) => Response {
  return (request) => {
    if (!isAuthorized(request.headers.get("authorization"), deps.cronSecret)) {
      if (!deps.cronSecret) deps.log.warn("tick rejected: CRON_SECRET is not set");
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    const work = (async () => {
      try {
        await deps.runTick();
      } catch (err) {
        deps.log.error("tick failed", { err: err instanceof Error ? (err.stack ?? err.message) : String(err) });
      }
    })();
    deps.waitUntil(work);
    return Response.json({ accepted: true }, { status: 202 });
  };
}
