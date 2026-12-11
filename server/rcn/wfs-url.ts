import type { Area } from "../../shared/area";
import { wgs84ToPuwg92 } from "../../shared/puwg92";

/** Register of real-estate prices (Rejestr Cen Nieruchomości) of GUGiK: free since 2026-02-13, no key needed. */
export const RCN_WFS_URL = "https://mapy.geoportal.gov.pl/wss/service/rcn";
export const RCN_PAGE_SIZE = 1000;

/** The rectangle in EPSG:2180; the grid is slightly rotated against the meridians, so all four corners count. */
export function areaToPuwg92(area: Area): { minN: number; minE: number; maxN: number; maxE: number } {
  const corners = [
    wgs84ToPuwg92(area.south, area.west),
    wgs84ToPuwg92(area.south, area.east),
    wgs84ToPuwg92(area.north, area.west),
    wgs84ToPuwg92(area.north, area.east),
  ];
  return {
    minN: Math.floor(Math.min(...corners.map((c) => c.northing))),
    minE: Math.floor(Math.min(...corners.map((c) => c.easting))),
    maxN: Math.ceil(Math.max(...corners.map((c) => c.northing))),
    maxE: Math.ceil(Math.max(...corners.map((c) => c.easting))),
  };
}

/**
 * One page of undeveloped-land parcels sold since `since` inside the area. The service only filters reliably in
 * its native EPSG:2180 (northing first) and returns nothing when asked to reproject, so both ways are converted here.
 */
export function rcnParcelsUrl(opts: { area: Area; since: Date; startIndex: number; count?: number }): string {
  const b = areaToPuwg92(opts.area);
  const filter =
    `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"><fes:And>` +
    `<fes:BBOX><fes:ValueReference>GEOMETRIA</fes:ValueReference><gml:Envelope srsName="urn:ogc:def:crs:EPSG::2180">` +
    `<gml:lowerCorner>${b.minN} ${b.minE}</gml:lowerCorner><gml:upperCorner>${b.maxN} ${b.maxE}</gml:upperCorner></gml:Envelope></fes:BBOX>` +
    `<fes:PropertyIsEqualTo><fes:ValueReference>NIER_RODZAJ</fes:ValueReference><fes:Literal>nieruchomoscGruntowaNiezabudowana</fes:Literal></fes:PropertyIsEqualTo>` +
    `<fes:PropertyIsGreaterThanOrEqualTo><fes:ValueReference>DOK_DATA</fes:ValueReference><fes:Literal>${opts.since.toISOString().slice(0, 10)}</fes:Literal></fes:PropertyIsGreaterThanOrEqualTo>` +
    `</fes:And></fes:Filter>`;
  const params = new URLSearchParams({
    SERVICE: "WFS",
    REQUEST: "GetFeature",
    VERSION: "2.0.0",
    TYPENAMES: "ms:dzialki",
    COUNT: String(opts.count ?? RCN_PAGE_SIZE),
    STARTINDEX: String(opts.startIndex),
    FILTER: filter,
  });
  return `${RCN_WFS_URL}?${params.toString()}`;
}
