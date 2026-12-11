import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, loadFixtureText } from "../../tests/helpers/pglite-db";
import type { DbHandle } from "../db/client";
import { rcnParcels, rcnSync } from "../db/schema";
import { loadRcnTransactions, syncRcn } from "./sync";

let handle: DbHandle;
beforeAll(async () => {
  handle = await createTestDb();
});
afterAll(async () => handle.close());

const area = { south: 49.9, north: 50.05, west: 19.95, east: 20.2 };
const page = loadFixtureText("rcn/dzialki-sample.xml");
const at = (iso: string) => () => new Date(iso);
const noSleep = async () => {};

describe("RCN sync", () => {
  it("waits for budget before starting a page", async () => {
    const res = await syncRcn(handle.db, { area, now: at("2026-12-11T12:00:00Z"), remainingMs: () => 5000, fetchPage: async () => page, sleep: noSleep });
    expect(res).toEqual({ status: "paused", pages: 0, parcels: 0 });
    expect(await handle.db.select().from(rcnSync)).toHaveLength(0);
  });

  it("stores a short last page, finishes and then stays fresh for a week", async () => {
    const urls: string[] = [];
    const fetchPage = async (url: string) => (urls.push(url), page);
    const first = await syncRcn(handle.db, { area, now: at("2026-12-11T12:00:00Z"), remainingMs: () => 60_000, fetchPage, sleep: noSleep });
    expect(first).toEqual({ status: "done", pages: 1, parcels: 6 });
    expect(new URL(urls[0]!).searchParams.get("STARTINDEX")).toBe("0");
    expect(await handle.db.select().from(rcnParcels)).toHaveLength(6);
    const [state] = await handle.db.select().from(rcnSync);
    expect(state).toMatchObject({ cursor: 6, finishedAt: new Date("2026-12-11T12:00:00Z") });

    const again = await syncRcn(handle.db, { area, now: at("2026-12-13T12:00:00Z"), remainingMs: () => 60_000, fetchPage, sleep: noSleep });
    expect(again.status).toBe("fresh");
    expect(urls).toHaveLength(1);

    const sales = await loadRcnTransactions(handle.db, new Date("2026-12-11T12:00:00Z"));
    expect(sales.map((s) => Math.round(s.ppm2)).sort((a, b) => a - b)).toEqual([10, 233, 547]);
  });

  it("downloads again after a week, or at once for a different area, dropping rows it no longer sees", async () => {
    const empty = page.replace(/<wfs:member>[\s\S]*<\/wfs:member>/, "");
    const weekLater = await syncRcn(handle.db, { area, now: at("2026-12-19T12:00:00Z"), remainingMs: () => 60_000, fetchPage: async () => page, sleep: noSleep });
    expect(weekLater.status).toBe("done");
    expect(await handle.db.select().from(rcnParcels)).toHaveLength(6);

    const moved = await syncRcn(handle.db, { area: { ...area, north: 50.2 }, now: at("2026-12-19T13:00:00Z"), remainingMs: () => 60_000, fetchPage: async () => empty, sleep: noSleep });
    expect(moved).toEqual({ status: "done", pages: 1, parcels: 0 });
    expect(await handle.db.select().from(rcnParcels)).toHaveLength(0);
  });
});
