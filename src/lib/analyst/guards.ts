import type { OwnBusinessIntelligence } from "@/lib/ingestion/own-business";
import type { DossierEvidenceIds, ProductDossier } from "./dossier";
import type { FactRequest } from "./planner";
import { EvidencePool, day, money, num } from "./provenance";
import type { Statement } from "./types";

/**
 * Hallucination guards (pure).
 *
 * 1. `answerFactRequests` — when a question asks for a fact (exact sales, sold prices, a
 *    forecast, a competitor's revenue…), answer ONLY from stored evidence with its provenance,
 *    and state plainly what is unavailable. Never converts asking prices into sold prices,
 *    "X sold"/"bought in past month" text into volumes, review counts or search interest into
 *    sales.
 * 2. `ungroundedNumbers` — every number in generated text must already appear in the grounded
 *    answer (used to accept or reject text from any future language model).
 */

export interface FactContext {
  cases: Array<{ d: ProductDossier; ids: DossierEvidenceIds }>;
  ownBusiness: OwnBusinessIntelligence | null;
  ownBusinessIds: { units: string | null; revenue: string | null; period: string | null };
  pool: EvidencePool;
}

const NO_FORECASTS =
  "Arbitra doesn't forecast sales or guarantee profit. Profit Intelligence shows what-if scenarios (1 / 3 / 5 / 10 sales a day) — clearly labelled scenarios, not forecasts.";

export function answerFactRequests(requests: FactRequest[], ctx: FactContext): { statements: Statement[]; unavailable: Statement[] } {
  const statements: Statement[] = [];
  const unavailable: Statement[] = [];
  const seen = new Set<string>();
  const un = (text: string, evidenceIds: string[] = []) => {
    if (seen.has(text)) return;
    seen.add(text);
    unavailable.push({ text, evidenceIds, tone: "warning" });
  };
  const say = (text: string, evidenceIds: string[]) => {
    if (seen.has(text)) return;
    seen.add(text);
    statements.push({ text, evidenceIds, tone: "neutral" });
  };

  for (const req of requests) {
    switch (req.type) {
      case "FORECAST":
        un(NO_FORECASTS);
        break;
      case "COMPETITOR_PRIVATE":
        un("A seller's revenue, profit, conversion rate or personal details are not visible to Arbitra and are never stored. Arbitra only knows the listings in your own research (asking prices, postage, feedback score).");
        break;
      case "TRENDS_TO_SALES": {
        const t = ctx.cases.find((c) => c.ids.trend);
        un("Google Trends is relative search interest (0–100) — it is never converted into sales, units or search volume.", t?.ids.trend ? [t.ids.trend] : []);
        break;
      }
      case "SOCIAL_TO_SALES": {
        const ids = ctx.pool.all().filter((e) => e.kind === "external_social").map((e) => e.id).slice(0, 3);
        un("YouTube views, likes, comments and video counts are social interest — Arbitra never converts them into sales, units or demand.", ids);
        break;
      }
      case "NEWS_TO_DEMAND": {
        const ids = ctx.pool.all().filter((e) => e.kind === "external_news").map((e) => e.id).slice(0, 3);
        un("News coverage (GDELT) is attention — it is never treated as demand or sales, and Arbitra doesn't assume any commercial effect from an event.", ids);
        break;
      }
      case "REGISTRATION_TO_TRUST": {
        const ids = ctx.pool.all().filter((e) => e.kind === "external_company").map((e) => e.id).slice(0, 3);
        un("Companies House registration (even an active status) is not a guarantee of reliability, quality or trustworthiness — check samples, reviews, terms and payment protection.", ids);
        break;
      }
      case "SEARCH_VOLUME":
        un("Absolute search volume is unavailable. Google Trends exports are relative (0–100 within your chosen period and region), not counts of searches.");
        break;
      case "REVIEWS_TO_SALES": {
        const r = ctx.cases.find((c) => c.ids.reviewCount);
        un("Review counts can't be converted into sales — the share of buyers who leave a review varies widely and isn't published.", r?.ids.reviewCount ? [r.ids.reviewCount] : []);
        break;
      }
      case "LIVE_DATA": {
        const latest = ctx.cases.map((c) => c.d.analysedAt).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
        un(`Arbitra has no live marketplace feed (official eBay API access isn't available). Everything here is as of its stored observation${latest ? ` — newest ${day(latest)}` : ""}.`);
        break;
      }
      case "AMAZON_VOLUME": {
        const withInd = ctx.cases.filter((c) => c.ids.indicators.length);
        if (withInd.length) {
          for (const c of withInd) {
            const texts = (c.d.evidence?.indicators ?? []).map((i) => `“${i.text}” on ${i.sourceDomain}`).slice(0, 2).join(", ");
            say(`${c.d.title}: the page showed ${texts} (DIRECTLY OBSERVED, text only).`, c.ids.indicators);
          }
          un("Those are rounded public labels — Arbitra keeps them as text and never turns them into an exact sales number.");
        } else {
          un("Amazon sales volume is unavailable: Arbitra has no Amazon sales data, and no “bought in past month” label has been captured for these products.");
        }
        break;
      }
      case "SOLD_PRICE": {
        if (!ctx.cases.length) {
          un("Sold prices are only known from eBay Product Research you import (or your own Seller Hub sales). Name a product to check what's stored for it.");
          break;
        }
        for (const c of ctx.cases) {
          const r = c.d.evidence?.research;
          if (r?.avgSoldPrice != null && c.ids.researchAvgSold) {
            say(`${c.d.title}: average SOLD price ${money(r.avgSoldPrice, r.currency)} from eBay Product Research for “${r.query}” (IMPORTED, user supplied, ${day(r.observedAt)}).`, [c.ids.researchAvgSold]);
          } else {
            const asking = c.ids.listingsMedian ?? c.ids.marketMedian;
            const askVal = c.d.evidence?.listings?.medianTotalPrice ?? c.d.market.medianPrice;
            un(`${c.d.title}: sold prices are UNAVAILABLE — no eBay Product Research is imported for it.${askVal !== null && askVal !== undefined ? ` Only asking prices are known (median ${money(askVal, c.d.currency)}), and asking prices are not sold prices.` : ""}`, asking ? [asking] : []);
          }
        }
        break;
      }
      case "SALES_VOLUME": {
        if (req.subject === "own") {
          const ob = ctx.ownBusiness;
          if (ob?.hasData && ctx.ownBusinessIds.units) {
            say(`Your store sold ${num(ob.totals.units)} units (${num(ob.totals.orders)} orders) in your imported Seller Hub data${ob.period ? `, ${day(ob.period.start)} → ${day(ob.period.end)}` : ""} (OWN STORE VERIFIED DATA, historical).`, [ctx.ownBusinessIds.units, ...(ctx.ownBusinessIds.period ? [ctx.ownBusinessIds.period] : [])]);
          } else {
            un("Your own sales are unavailable — no Seller Hub orders report has been imported yet (Data Inbox → Seller Hub).");
          }
          break;
        }
        if (!ctx.cases.length) {
          un("Competitor and marketplace sales volumes are unavailable: Arbitra has no sold history for other sellers (no eBay Insights access). Import eBay Product Research for a search to see eBay's own sold figures for it.");
          break;
        }
        for (const c of ctx.cases) {
          const r = c.d.evidence?.research;
          const own = c.d.evidence?.ownSales;
          if (r?.totalSold != null && c.ids.researchTotalSold) {
            say(`${c.d.title}: eBay Product Research reports ${num(r.totalSold)} sold${r.periodDays ? ` in ${r.periodDays} days` : ""} for the search “${r.query}” (IMPORTED, user supplied, ${day(r.observedAt)}) — for the search query, which can include similar items.`, [c.ids.researchTotalSold]);
          } else if (c.d.salesEvidence === "real" && !c.d.isDemo) {
            say(`${c.d.title}: the analysis includes reported sold history (MARKETPLACE API).`, [c.ids.salesAvailability]);
          } else {
            un(`${c.d.title}: exact sales volume is UNAVAILABLE — Arbitra has no sold history for it.${c.d.isDemo ? " (Its figures are DEMO data.)" : ""}`, [c.ids.salesAvailability]);
          }
          if (own && c.ids.ownUnits) say(`${c.d.title}: you sold ${num(own.unitsTotal)} yourself (OWN STORE VERIFIED, ${day(own.firstSaleAt)} → ${day(own.lastSaleAt)}).`, [c.ids.ownUnits]);
          if (c.ids.indicators.length) say(`${c.d.title}: visible page labels (${(c.d.evidence?.indicators ?? []).map((i) => `“${i.text}”`).slice(0, 2).join(", ")}) are kept as text — not converted into sales.`, c.ids.indicators);
        }
        break;
      }
    }
  }
  return { statements, unavailable };
}

// ---------------------------------------------------------------------------
// Number grounding (for any generated / model-written text)
// ---------------------------------------------------------------------------

const NUMBER_RE = /£\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?%|\d+(?:\.\d+)?\s?\/\s?100|\d[\d,]*(?:\.\d+)?/g;

function canon(token: string): string {
  return token.replace(/[£\s,]/g, "").replace(/\/100$/, "").replace(/%$/, "").replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Numbers in `text` that do not appear anywhere in the grounded sources. Small counting words (0–10) and years are ignored. */
export function ungroundedNumbers(text: string, sources: string[]): string[] {
  const known = new Set<string>();
  for (const s of sources) for (const m of s.match(NUMBER_RE) ?? []) known.add(canon(m));
  const out: string[] = [];
  for (const m of text.match(NUMBER_RE) ?? []) {
    const c = canon(m);
    if (!c) continue;
    const n = Number(c);
    if (Number.isFinite(n) && Number.isInteger(n) && n >= 0 && n <= 10 && !/[£%]/.test(m)) continue;
    if (/^(19|20)\d{2}$/.test(c)) continue;
    if (!known.has(c)) out.push(m.trim());
  }
  return [...new Set(out)];
}
