import { it } from "vitest";
import { writeFileSync } from "node:fs";
import { DEMO_CATALOG } from "@/lib/providers/demo/catalog";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { analyseOpportunity } from "@/lib/intelligence/opportunity";
import { demoAnalysis, liveLikeAnalysisWithoutSales } from "../helpers/analysis-fixture";
it("dbg", async () => {
  const now = new Date("2026-10-05T10:00:00Z");
  const rows: unknown[] = [];
  for (const a of DEMO_CATALOG) {
    const r = await demoAnalysis(a.asin, DEFAULT_SETTINGS, now);
    const i = analyseOpportunity(r, [], DEFAULT_SETTINGS, now);
    rows.push([a.asin, r.product.title.slice(0, 30), r.verdict.code, r.opportunity, i.opportunity.score, i.classification.code, i.confidence.level, i.scores.demand.score, i.scores.competition.score, i.scores.profitability.score, i.scores.risk.score, i.classification.concerns.map((c) => c.code).join("|"), i.headline]);
  }
  const l = await liveLikeAnalysisWithoutSales("B0DEMO0002", now);
  const li = analyseOpportunity(l, [], DEFAULT_SETTINGS, now);
  rows.push(["LIVE", li.opportunity.score, li.classification.code, li.confidence.level, li.scores.demand.summary, li.headline, li.opportunity.reasons.map((r) => r.label + ": " + r.detail)]);
  writeFileSync("/tmp/dbg.json", rows.map((r) => JSON.stringify(r)).join("\n"));
});
