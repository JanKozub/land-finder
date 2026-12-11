import type { DealFlag, DealSignal, PlotBucket } from "../../shared/deals";
import { stripDiacritics } from "../dedup/normalize";

/** Lowercased, without diacritics and with collapsed whitespace, so one ASCII pattern covers every spelling. */
export function foldText(s: string): string {
  return stripDiacritics(s).toLowerCase().replace(/\s+/g, " ").trim();
}

// Order matters: "rolno-budowlana" is sold as buildable land, so building wins over agricultural.
const BUCKET_PATTERNS: [PlotBucket, RegExp][] = [
  ["building", /budowl|building|mieszkaniow/],
  ["agricultural", /roln|agricult|siedlisk|habitat/],
  ["recreational", /rekreac|recreat|ogrod|letnisk/],
  ["forest", /lesn|\blas\b|woodland|forest/],
];

function bucketOf(folded: string): PlotBucket | null {
  for (const [bucket, re] of BUCKET_PATTERNS) if (re.test(folded)) return bucket;
  return null;
}

/**
 * The land type of a property from the portals' own "plot type" values (most frequent wins), falling back to the
 * title. An explicit but unrecognised type (e.g. "inwestycyjna") stays "other" instead of being guessed from the title.
 */
export function plotBucket(plotTypes: readonly (string | null)[], title: string): PlotBucket {
  const explicit = plotTypes.filter((t): t is string => Boolean(t && t.trim()));
  if (explicit.length) {
    const counts = new Map<PlotBucket, number>();
    for (const t of explicit) {
      const b = bucketOf(foldText(t));
      if (b) counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    let best: PlotBucket | null = null;
    for (const [bucket] of BUCKET_PATTERNS) {
      const n = counts.get(bucket) ?? 0;
      if (n > 0 && (best === null || n > (counts.get(best) ?? 0))) best = bucket;
    }
    return best ?? "other";
  }
  return bucketOf(foldText(title)) ?? "other";
}

const SIGNAL_PATTERNS: [DealSignal, RegExp][] = [
  ["utilities", /(?<!brak |bez )\b(media|mediow|mediami|prad|woda|gaz|wodociag|kanalizacj\w*|uzbrojon\w*)\b/],
  ["zoning", /\bmpzp\b|warunk\w* zabudowy|\bwz\b|pozwoleni\w* na budowe|plan\w* zagospodarowania|plan\w* miejscow/],
  ["urgent", /\bpiln|\bokazj|szybk\w* sprzedaz/],
  ["negotiable", /negocjacj/],
];

// A share in the access road is normal for a plot and must not read as "only a share of the plot is for sale".
const ROAD_SHARE = String.raw`(?! (\d+\/\d+ )?(czesci )?(w|we|do) (drodze|drogi|dzialce drog|dzialki drog))`;

const FLAG_PATTERNS: [DealFlag, RegExp][] = [
  ["share", new RegExp(String.raw`\budzial\w*\b${ROAD_SHARE}|\bwspolwlasn\w*\b(?! (w |we )?(drodze|drogi))|\bczesc\w* ulamkow`)],
  ["no_building", /bez (prawa|mozliwosci) zabudowy|brak mozliwosci zabudowy|zakaz\w* zabudowy|\bnie ?budowlan/],
  ["no_access", /\b(brak|bez) (dojazdu|dostepu do drogi|drogi dojazdowej)/],
  ["lease", /\bdzierzaw/],
  ["flood", /(?<!nie |poza terenem |poza obszarem |poza strefa )\bzalewow|\bpodtopi/],
  ["landslide", /(?<!brak |bez |poza terenem |poza obszarem )\bosuwisk/],
  ["power_line", /lini\w* (wysokiego|sredniego) napiecia|\bslup\w* (energetyczn|wysokiego)|pod lini\w* energetyczn/],
  ["easement", /\bsluzebnosc/],
];

/** Positive hints found in an already folded text. */
export function textSignals(folded: string): DealSignal[] {
  return SIGNAL_PATTERNS.filter(([, re]) => re.test(folded)).map(([s]) => s);
}

/** Red flags found in an already folded text. */
export function textFlags(folded: string): DealFlag[] {
  return FLAG_PATTERNS.filter(([, re]) => re.test(folded)).map(([f]) => f);
}
