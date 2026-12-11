import { describe, expect, it } from "vitest";
import { latestDrop } from "./drop";
import { foldText, plotBucket, textFlags, textSignals } from "./flags";
import { MIN_COMPARABLES, scoreDeals, type DealCandidate } from "./score";

const flags = (s: string) => textFlags(foldText(s));
const signals = (s: string) => textSignals(foldText(s));

describe("plotBucket", () => {
  it("prefers the portal's plot type and maps every portal's spelling", () => {
    expect(plotBucket(["dzialki-budowlane"], "Działka")).toBe("building");
    expect(plotBucket(["rolno-budowlana"], "Działka rolna")).toBe("building");
    expect(plotBucket(["agricultural", "building", "building"], "x")).toBe("building");
    expect(plotBucket(["leśna"], "Działka budowlana")).toBe("forest");
    expect(plotBucket(["inwestycyjna"], "Działka budowlana")).toBe("other");
  });

  it("falls back to the title when no listing names a type", () => {
    expect(plotBucket([null], "Działka budowlana 10 a, Wieliczka")).toBe("building");
    expect(plotBucket([], "Działka rolna z możliwością zabudowy")).toBe("agricultural");
    expect(plotBucket([null, ""], "Ładna działka")).toBe("other");
  });
});

describe("text flags and signals", () => {
  it("flags a share of the plot but not a share in the access road", () => {
    expect(flags("Sprzedam udział 1/2 w działce")).toContain("share");
    expect(flags("Współwłasność nieruchomości")).toContain("share");
    expect(flags("Działka wraz z udziałem w drodze dojazdowej")).not.toContain("share");
    expect(flags("z udziałem 1/4 w drodze")).not.toContain("share");
    expect(flags("współwłasność drogi wewnętrznej")).not.toContain("share");
  });

  it("respects negations", () => {
    expect(flags("teren zalewowy")).toContain("flood");
    expect(flags("działka nie zalewowa, teren niezalewowy")).not.toContain("flood");
    expect(flags("brak osuwisk")).not.toContain("landslide");
    expect(signals("brak mediów")).not.toContain("utilities");
    expect(signals("działka nieuzbrojona")).not.toContain("utilities");
  });

  it("finds utilities, zoning and urgency", () => {
    expect(signals("Prąd i woda w drodze, wydane WZ. Pilnie sprzedam, cena do negocjacji")).toEqual(["utilities", "zoning", "urgent", "negotiable"]);
    expect(flags("linia wysokiego napięcia nad działką, służebność przejazdu")).toEqual(["power_line", "easement"]);
  });
});

describe("latestDrop", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const at = (d: string) => new Date(`${d}T10:00:00Z`);

  it("reports the last change when it is a recent decrease", () => {
    expect(latestDrop([{ price: 300_000, observedAt: at("2026-11-01") }, { price: 300_000, observedAt: at("2026-11-20") }, { price: 270_000, observedAt: at("2026-12-10") }], now)).toEqual({
      pct: 0.1,
      from: 300_000,
      to: 270_000,
      at: "2026-12-10T10:00:00.000Z",
    });
  });

  it("ignores increases, old cuts and single observations", () => {
    expect(latestDrop([{ price: 270_000, observedAt: at("2026-12-01") }, { price: 300_000, observedAt: at("2026-12-10") }], now)).toBeNull();
    expect(latestDrop([{ price: 300_000, observedAt: at("2026-09-01") }, { price: 270_000, observedAt: at("2026-10-01") }], now)).toBeNull();
    expect(latestDrop([{ price: 300_000, observedAt: at("2026-12-10") }], now)).toBeNull();
  });
});

describe("scoreDeals", () => {
  // ~111 m of latitude per 0.001°, so every offer sits well inside the first 3 km radius unless a test moves it.
  const base = (id: number, o: Partial<DealCandidate> = {}): DealCandidate => ({
    id,
    lat: 49.98 + (id % 10) * 0.001,
    lon: 20.05,
    areaM2: 1000,
    price: 300_000,
    isActive: true,
    isPrivate: null,
    bucket: "building",
    negotiable: false,
    textSignals: [],
    textFlags: [],
    drop: null,
    ...o,
  });
  const neighbours = (n = MIN_COMPARABLES) => Array.from({ length: n }, (_, i) => base(i + 1));

  it("puts an offer at the median at 50 and one 30 % below it at 80", () => {
    const res = scoreDeals([...neighbours(), base(100, { price: 210_000 })], { minDropPct: 5 });
    expect(res.get(1)!.score).toBe(50);
    expect(res.get(100)!).toMatchObject({ score: 80, deal: { medianPpm2: 300, comparables: 8, radiusKm: 3, pctBelow: 0.3, bucket: "building" } });
  });

  it("adds signals and subtracts red flags", () => {
    const pool = neighbours();
    const good = base(100, { price: 240_000, isPrivate: true, negotiable: true, textSignals: signals("media mpzp"), drop: { pct: 0.08, from: 260_000, to: 240_000, at: "2026-12-10T10:00:00.000Z" } });
    const bad = base(101, { price: 240_000, textFlags: flags("udział 1/2 w działce") });
    const res = scoreDeals([...pool, good, bad], { minDropPct: 5 });
    expect(res.get(100)!.deal.signals).toEqual(["price_drop", "zoning", "private", "utilities", "negotiable"]);
    expect(res.get(100)!.score).toBe(50 + 20 + 5 + 4 + 3 + 3 + 2);
    expect(res.get(101)!).toMatchObject({ score: 35, deal: { flags: ["share"] } });
  });

  it("caps an implausibly cheap offer and flags it", () => {
    const res = scoreDeals([...neighbours(), base(100, { price: 60_000 })], { minDropPct: 5 });
    expect(res.get(100)!).toMatchObject({ score: 60, deal: { flags: ["suspicious_price"] } });
  });

  it("compares only within the land type, a similar area and reach", () => {
    const pool = neighbours();
    const res = scoreDeals(
      [
        ...pool,
        base(100, { bucket: "agricultural", price: 50_000 }),
        base(101, { areaM2: 5000, price: 500_000 }),
        base(102, { lat: 50.5, price: 100_000 }),
        base(103, { isActive: false, price: 100_000 }),
      ],
      { minDropPct: 5 },
    );
    expect([100, 101, 102, 103].map((id) => res.has(id))).toEqual([false, false, false, false]);
    // The inactive offer still serves as a comparable for the others.
    expect(res.get(1)!.deal.comparables).toBe(8);
  });

  it("widens the radius until there are enough comparables", () => {
    // Four neighbours close by, four more about 5 km north.
    const close = Array.from({ length: 4 }, (_, i) => base(i + 1));
    const far = Array.from({ length: 4 }, (_, i) => base(i + 10, { lat: 49.98 + 0.045 + i * 0.001 }));
    const res = scoreDeals([...close, ...far, base(100, { lat: 49.98 })], { minDropPct: 5 });
    expect(res.get(100)!.deal.radiusKm).toBe(6);
    // The same 30 % gap counts for less when the comparables are that far away: 50 + 30 × 0.75.
    const cheap = scoreDeals([...close, ...far, base(100, { lat: 49.98, price: 210_000 })], { minDropPct: 5 });
    expect(cheap.get(100)!).toMatchObject({ score: 73, deal: { pctBelow: 0.3, radiusKm: 6 } });
  });
});
