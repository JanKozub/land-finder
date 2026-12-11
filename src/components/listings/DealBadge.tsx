import { DEAL_FLAG_LABEL, DEAL_SIGNAL_LABEL, PLOT_BUCKET_LABEL, formatPctBelow, type DealBreakdown } from "@shared/deals";
import type { PropertyDto } from "@shared/schemas";
import { formatDate, formatPln, pluralPl } from "@/lib/format";
import { Badge } from "../ui";

/** From this score a card is marked as a bargain (alerts use the threshold from the settings). */
export const HOT_DEAL_SCORE = 70;

const offers = (n: number) => pluralPl(n, ["oferta", "oferty", "ofert"]);
const sales = (n: number) => pluralPl(n, ["transakcja", "transakcje", "transakcji"]);

function summary(deal: DealBreakdown): string {
  return `${formatPctBelow(deal.pctBelow)} wobec mediany ${deal.medianPpm2} zł/m² (${offers(deal.comparables)} w promieniu ${deal.radiusKm} km)`;
}

/** Price against the neighbourhood median; a strong badge from the bargain threshold up, plus the first red flag. */
export function DealBadge({ item }: { item: Pick<PropertyDto, "dealScore" | "deal"> }) {
  const { deal, dealScore } = item;
  if (!deal || dealScore === null) return null;
  const hot = dealScore >= HOT_DEAL_SCORE;
  const tone = hot ? "bg-emerald-600 text-white" : deal.pctBelow > 0 ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600";
  return (
    <>
      <Badge className={tone} title={`Ocena okazji ${dealScore}/100 · ${summary(deal)}`}>
        {hot ? `okazja ${dealScore} · ${formatPctBelow(deal.pctBelow)}` : `${formatPctBelow(deal.pctBelow)} vs okolica`}
      </Badge>
      {deal.flags.length > 0 && (
        <Badge className="bg-amber-100 text-amber-800" title={deal.flags.map((f) => DEAL_FLAG_LABEL[f]).join(", ")}>
          ⚠ {DEAL_FLAG_LABEL[deal.flags[0]!]}
          {deal.flags.length > 1 && ` +${deal.flags.length - 1}`}
        </Badge>
      )}
    </>
  );
}

/** The full reasoning behind a score, for the details drawer. */
export function DealDetails({ item }: { item: Pick<PropertyDto, "dealScore" | "deal"> }) {
  const { deal, dealScore } = item;
  if (!deal || dealScore === null) return null;
  return (
    <section>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Ocena okazji</h4>
      <p className="text-sm">
        <span className="font-bold">{dealScore}/100</span> · {summary(deal)}
      </p>
      <p className="mt-1 text-[11px] text-slate-500">
        Porównanie z ofertami działek typu „{PLOT_BUCKET_LABEL[deal.bucket]}” o zbliżonej powierzchni. 50 = cena równa medianie, każdy procent poniżej to
        punkt więcej (mniej, gdy porównanie pochodzi z dalszego promienia); ceny ofertowe, nie transakcyjne.
      </p>
      {deal.rcn && (
        <p className="mt-1 text-sm">
          Ceny transakcyjne: {formatPctBelow(deal.rcn.pctBelow)} wobec mediany {deal.rcn.medianPpm2} zł/m²
          <span className="text-slate-500">
            {" "}
            ({sales(deal.rcn.comparables)} w promieniu {deal.rcn.radiusKm} km z ostatnich {deal.rcn.months} mies., Rejestr Cen Nieruchomości)
          </span>
        </p>
      )}
      {deal.drop && (
        <p className="mt-1 text-sm text-emerald-700">
          Obniżka −{Math.round(deal.drop.pct * 100)} % ({formatPln(deal.drop.from)} → {formatPln(deal.drop.to)}), {formatDate(deal.drop.at)}
        </p>
      )}
      {(deal.signals.length > 0 || deal.flags.length > 0) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {deal.signals.map((s) => (
            <Badge key={s} className="bg-emerald-50 text-emerald-700">
              {DEAL_SIGNAL_LABEL[s]}
            </Badge>
          ))}
          {deal.flags.map((f) => (
            <Badge key={f} className="bg-amber-100 text-amber-800">
              ⚠ {DEAL_FLAG_LABEL[f]}
            </Badge>
          ))}
        </div>
      )}
    </section>
  );
}
