import "server-only";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { formatMoney } from "@/lib/domain/format";
import { VERDICTS } from "@/lib/domain/scoring";
import { SOURCE_LABELS } from "@/lib/domain/types";
import { env } from "@/lib/env";

/**
 * "Explain This Product". Uses Claude when ANTHROPIC_API_KEY is set, otherwise
 * a deterministic plain-English summary built from the same numbers. Either way
 * the explanation may only use figures from the analysis and must never claim
 * that profit is guaranteed.
 */

export interface Explanation {
  text: string;
  generatedBy: "ai" | "rules";
  model?: string;
}

export function factsFor(r: AnalysisResult) {
  const c = r.product.currency;
  return {
    product: r.product.title,
    verdict: VERDICTS[r.verdict.code].label,
    verdictReason: r.verdict.reason,
    opportunity: r.opportunity,
    scores: { demand: r.scores.demand.score, competition: r.scores.competition.score, profit: r.scores.profit.score, risk: r.scores.risk.score },
    dataConfidence: `${r.dataConfidence.score}% (${r.dataConfidence.level})`,
    salesLast7Days: r.sales.windows[7].value,
    salesLast30Days: r.sales.windows[30].value,
    salesDataSource: SOURCE_LABELS[r.sales.source],
    salesAreEstimates: r.sales.isEstimated,
    closelyMatchedSellers: r.competition.uniqueSellers,
    similarListings: r.competition.similarListings,
    salesToCompetitionRatio: r.competition.salesToCompetitionRatio,
    medianCompetitorPrice: formatMoney(r.competition.medianPrice, c),
    targetSalePrice: formatMoney(r.profit.targetSalePrice.value, c),
    targetPriceIsYours: r.profit.targetSalePrice.source === "user",
    lowestCompetitorPrice: formatMoney(r.competition.lowestPrice, c),
    supplierPrice: formatMoney(r.profit.supplierPrice.value, c),
    breakEvenPrice: formatMoney(r.profit.targets?.breakEven ?? null, c),
    estimatedProfit: r.profit.result ? formatMoney(r.profit.result.profit, c) : "unavailable",
    estimatedMarginPct: r.profit.result?.marginPct ?? null,
    competitorsBelowBreakEven: r.competition.pricedBelowBreakEven,
    competitorsWithin5PctOfBreakEven: r.competition.pricedNearBreakEven,
    trend: r.trend.code ?? r.trend.reason,
    reasonsFor: r.why,
    risks: r.risks,
    isDemoData: r.isDemo,
  };
}

export function ruleBasedExplanation(r: AnalysisResult): string {
  const f = factsFor(r);
  const parts: string[] = [];
  const verdict = r.verdict.code;
  const s30 = f.salesLast30Days;
  const est = f.salesAreEstimates ? "estimated " : "";

  if (verdict === "INSUFFICIENT_DATA") {
    parts.push(`There isn't enough reliable data to judge this product yet. ${r.verdict.reason}`);
  } else if (s30 !== null) {
    const ratio = f.salesToCompetitionRatio;
    const relation =
      ratio === null ? "" : ratio >= 1.5 ? " — demand is relatively strong compared with the number of competing sellers" : ratio < 0.75 ? " — that's a lot of sellers sharing relatively few sales" : " — demand and competition are fairly balanced";
    parts.push(`${s30} ${est}matched sales were seen in the last 30 days across ${f.closelyMatchedSellers} closely matched competing seller(s)${relation}.`);
  }
  if (r.profit.result) {
    parts.push(
      `${f.targetPriceIsYours ? `At your target price of ${f.targetSalePrice}` : `At the median competitor price of ${f.medianCompetitorPrice}`}, buying at ${f.supplierPrice} leaves an estimated ${f.estimatedProfit} per sale (${f.estimatedMarginPct?.toFixed(1)}% margin) after estimated fees. Break-even is about ${f.breakEvenPrice}.`,
    );
  }
  if (f.competitorsBelowBreakEven > 0) parts.push(`${f.competitorsBelowBreakEven} competitor(s) are already priced below that break-even, so matching the cheapest sellers would lose money.`);
  else if (f.competitorsWithin5PctOfBreakEven > 0) parts.push(`${f.competitorsWithin5PctOfBreakEven} competitor(s) are within 5% of the break-even price, which leaves little room for a price war.`);
  if (r.risks.length) parts.push(`Main concerns: ${r.risks.slice(0, 3).join("; ")}.`);
  const closing: Record<string, string> = {
    EXCELLENT: "Overall this looks well worth researching further, but it is not a guaranteed winner — check supplier stock, listing rules and your own costs first.",
    STRONG: "Overall this product is worth further research, but it is not a guaranteed winner.",
    PROMISING: "It may be worth a closer look, but the numbers don't make a strong case on their own.",
    COMPETITIVE: "It's a competitive market — only worth pursuing if you can source cheaper or stand out.",
    AVOID: "The current numbers don't support listing this product.",
    OVERSATURATED: "Too many sellers are competing for too few sales for this to look attractive right now.",
    LOW_DEMAND: "Demand is too low right now to justify listing it.",
    INSUFFICIENT_DATA: "Gather more data (e.g. connect a sold-data source or re-scan over a few days) before deciding.",
  };
  parts.push(closing[verdict]);
  if (f.isDemoData) parts.push("(This explanation is based on DEMO data, not real marketplace data.)");
  return parts.join(" ");
}

export async function explainAnalysis(r: AnalysisResult): Promise<Explanation> {
  const e = env();
  if (!e.ANTHROPIC_API_KEY) return { text: ruleBasedExplanation(r), generatedBy: "rules" };
  const system = [
    "You explain ecommerce product-research results to a beginner reseller in plain British English.",
    "Use ONLY the facts provided. Never invent numbers, sellers or sales.",
    "If a figure is an estimate or unavailable, say so. If isDemoData is true, say the data is demo data.",
    "Never claim profit is guaranteed or that the product will sell. Do not give legal advice; mention that IP/brand restrictions should be checked when relevant.",
    "Write 2–4 short paragraphs, no headings, no bullet lists, under 170 words.",
  ].join(" ");
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": e.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: e.ANTHROPIC_MODEL,
        max_tokens: 500,
        system,
        messages: [{ role: "user", content: `Explain this product analysis:\n${JSON.stringify(factsFor(r), null, 2)}` }],
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
    const text = data.content?.filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
    if (!text) throw new Error("empty response");
    return { text, generatedBy: "ai", model: e.ANTHROPIC_MODEL };
  } catch (err) {
    return {
      text: `${ruleBasedExplanation(r)}\n\n(AI explanation unavailable: ${err instanceof Error ? err.message : "request failed"}. Showing the automatic summary instead.)`,
      generatedBy: "rules",
    };
  }
}
