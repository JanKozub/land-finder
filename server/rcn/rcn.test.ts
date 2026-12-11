import { describe, expect, it } from "vitest";
import { loadFixtureText } from "../../tests/helpers/pglite-db";
import { parseRcnParcels, type RcnParcel } from "./parse";
import { aggregateTransactions, rcnBenchmark, rcnBucket, type RcnTransaction } from "./transactions";
import { areaToPuwg92, rcnParcelsUrl } from "./wfs-url";

const area = { south: 49.9, north: 50.05, west: 19.95, east: 20.2 };

describe("RCN query URL", () => {
  it("asks in EPSG:2180, northing first, for undeveloped land since a date", () => {
    const box = areaToPuwg92(area);
    expect(box.minN).toBeGreaterThan(220_000);
    expect(box.maxN).toBeLessThan(250_000);
    expect(box.minE).toBeGreaterThan(560_000);
    expect(box.maxE).toBeLessThan(590_000);
    const url = new URL(rcnParcelsUrl({ area, since: new Date("2024-12-11T10:00:00Z"), startIndex: 2000 }));
    expect(url.searchParams.get("TYPENAMES")).toBe("ms:dzialki");
    expect(url.searchParams.get("STARTINDEX")).toBe("2000");
    expect(url.searchParams.get("COUNT")).toBe("1000");
    const filter = url.searchParams.get("FILTER")!;
    expect(filter).toContain(`<gml:lowerCorner>${box.minN} ${box.minE}</gml:lowerCorner>`);
    expect(filter).toContain("<fes:Literal>nieruchomoscGruntowaNiezabudowana</fes:Literal>");
    expect(filter).toContain("<fes:Literal>2024-12-11</fes:Literal>");
  });
});

describe("RCN parcels", () => {
  const { parcels, features } = parseRcnParcels(loadFixtureText("rcn/dzialki-sample.xml"));

  it("parses every parcel with its transaction, price, date, zoning and position", () => {
    expect(features).toBe(6);
    expect(parcels).toHaveLength(6);
    const p = parcels[0]!;
    expect(p).toMatchObject({ transactionType: "wolnyRynek", price: 280_000, share: "1/1", parcelAreaM2: 1200, zoning: "budownictwoMieszkanioweJednorodzinne", landUse: "gruntyRolne" });
    expect(p.soldAt.toISOString().slice(0, 10)).toBe("2025-09-24");
    // The sample was taken around Wieliczka.
    for (const parcel of parcels) {
      expect(parcel.lat).toBeGreaterThan(49.85);
      expect(parcel.lat).toBeLessThan(50.1);
      expect(parcel.lon).toBeGreaterThan(19.9);
      expect(parcel.lon).toBeLessThan(20.3);
    }
  });

  it("keeps only free-market sales of whole properties and sums their parcels", () => {
    const tx = aggregateTransactions(parcels);
    // Dropped: the 1/2 share and the sale at a discount.
    expect(tx.map((t) => [t.price, t.areaM2, Math.round(t.ppm2), t.bucket, t.parcels])).toEqual([
      [280_000, 1200, 233, "building", 1],
      [4_477_200, 8189, 547, "building", 2],
      [20_000, 2000, 10, "agricultural", 1],
    ]);
  });
});

describe("rcnBucket", () => {
  it("reads the local-plan designation", () => {
    expect(rcnBucket(["budownictwoMieszkanioweJednorodzinne;terenDrogWewnetrznych"])).toBe("building");
    expect(rcnBucket(["terenDrogWewnetrznych", "terenDrogPublicznych"])).toBeNull();
    expect(rcnBucket(["terenRolniczy"])).toBe("agricultural");
    expect(rcnBucket(["budownictwoMieszkanioweWielorodzinne"])).toBe("other");
    expect(rcnBucket([null, "brakMPZPLubWZ"])).toBe("other");
  });
});

describe("rcnBenchmark", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const sale = (i: number, o: Partial<RcnTransaction> = {}): RcnTransaction => ({
    id: `t${i}`,
    soldAt: new Date("2026-06-01"),
    price: 200_000 + i * 10_000,
    areaM2: 1000,
    ppm2: 200 + i * 10,
    bucket: "building",
    lat: 49.98 + i * 0.001,
    lon: 20.05,
    parcels: 1,
    ...o,
  });
  const plot = { lat: 49.98, lon: 20.05, areaM2: 1000, bucket: "building" as const };

  it("takes the median of recent comparable sales nearby", () => {
    const sales = [1, 2, 3, 4, 5].map((i) => sale(i));
    expect(rcnBenchmark(plot, sales, now)).toEqual({ medianPpm2: 230, comparables: 5, radiusKm: 3, months: 24 });
  });

  it("ignores old sales, other land types and very different areas", () => {
    const sales = [
      ...[1, 2, 3, 4].map((i) => sale(i)),
      sale(5, { soldAt: new Date("2024-01-01") }),
      sale(6, { bucket: "agricultural" }),
      sale(7, { areaM2: 5000 }),
    ];
    expect(rcnBenchmark(plot, sales, now)).toBeNull();
  });
});

// Type-only use keeps the parcel shape in the public surface of the module under test.
export type { RcnParcel };
