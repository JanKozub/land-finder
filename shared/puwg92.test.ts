import { describe, expect, it } from "vitest";
import { puwg92ToWgs84, wgs84ToPuwg92 } from "./puwg92";

describe("PUWG 1992 conversion", () => {
  it("keeps the central meridian at the false easting", () => {
    expect(wgs84ToPuwg92(52, 19).easting).toBeCloseTo(500_000, 6);
  });

  it("places parcels returned by the RCN service in the right towns", () => {
    // Coordinates copied from RCN features (northing, easting) for Wałbrzych and Kraków.
    const walbrzych = puwg92ToWgs84(328_491.69, 306_405.09);
    expect(walbrzych.lat).toBeCloseTo(50.77, 1);
    expect(walbrzych.lon).toBeCloseTo(16.28, 1);
    const krakow = puwg92ToWgs84(240_070.31, 564_981.82);
    expect(krakow.lat).toBeCloseTo(50.03, 1);
    expect(krakow.lon).toBeCloseTo(19.91, 1);
  });

  it("round-trips to about a millimetre", () => {
    for (const [lat, lon] of [[49.9873, 20.0646], [54.35, 18.65], [49.3, 22.9], [53.4, 14.55]] as const) {
      const p = wgs84ToPuwg92(lat, lon);
      const back = puwg92ToWgs84(p.northing, p.easting);
      expect(back.lat).toBeCloseTo(lat, 7);
      expect(back.lon).toBeCloseTo(lon, 7);
    }
  });
});
