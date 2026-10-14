import { STRENGTH_LABELS } from "./decision";
import type { AnalystPlan } from "./planner";
import type { AnalystData } from "./data";
import { analystConfidence } from "./confidence";
import { buildCase, keyFacts, nextActions, reasoningFromCase, st, type Draft, type ProductCase } from "./case";
import { SALE_BASIS_LABEL, salesEvidenceText } from "./dossier";
import { EvidencePool, day, money, num, pct, score } from "./provenance";
import type { AnswerTable, AnalystVerdict, Statement } from "./types";
import { reasonSubstance, VERDICT_LABELS } from "./types";
import { currencyMismatch, externalStatements, itemsFor } from "@/lib/external/evidence";

/** Single-product and product-comparison answers (pure). */

const VERDICT_RANK: Record<AnalystVerdict, number> = { STRONG_AVOID: 0, AVOID: 1, RESEARCH_MORE: 2, WATCH: 3, SELL: 4, STRONG_SELL: 5 };

function concernStatements(c: ProductCase): Statement[] {
  const out: Statement[] = [];
  c.d.classification?.concerns.forEach((x, i) => out.push(st(`${x.title}: ${x.detail}`, [c.ids.concerns[i]], x.severity === 3 ? "negative" : "warning")));
  c.d.productRisks.forEach((r, i) => out.push(st(`${r.label} (product check, severity ${r.severity}/3): ${r.detail}`, [c.ids.risks[i]], r.severity === 3 ? "negative" : "warning")));
  return out;
}

function crossStatements(c: ProductCase, stances: Array<"supports" | "warns" | "contradiction" | "neutral">): Statement[] {
  return c.cross.filter((f) => stances.includes(f.stance as never)).map((f) => ({ text: `${f.title}: ${f.text}`, evidenceIds: f.evidenceIds, tone: f.stance === "supports" ? "positive" : f.stance === "neutral" ? "neutral" : "warning" }));
}

function signalStatements(c: ProductCase, kind: "negative" | "positive"): Statement[] {
  return c.d.signals
    .filter((s) => (kind === "negative" ? s.severity === "warning" || s.severity === "critical" : s.severity === "positive"))
    .slice(0, 4)
    .map((s) => st(`${s.title} (${day(s.detectedAt)})${s.detail ? ` — ${s.detail}` : ""}`, [`sig:${s.key}`], kind === "negative" ? "warning" : "positive"));
}

function missingStatements(c: ProductCase): Statement[] {
  const out: Statement[] = [];
  for (const m of c.missingCritical) out.push(st(`${m} — unavailable.`, [], "warning"));
  for (const f of c.cross) if (f.stance === "unknown") for (const m of f.missing) out.push(st(`${f.dimensions[0]} × ${f.dimensions[1]} needs: ${m}`, f.evidenceIds, "warning"));
  return dedupe(out);
}

const dedupe = (xs: Statement[]) => xs.filter((s, i) => xs.findIndex((y) => y.text === s.text) === i);

function applyCase(draft: Draft, c: ProductCase) {
  draft.products = [{ productId: c.d.productId, title: c.d.title }];
  draft.isDemo = c.d.isDemo;
  draft.cross = c.cross;
  draft.contradictions = c.contradictions;
  draft.confidence = c.confidence;
  draft.reasoning = reasoningFromCase(c);
  draft.missingCritical = c.missingCritical;
  if (c.d.isDemo) draft.notes.push("This product uses DEMO data — not real marketplace data. Verdicts on demo data are capped at WATCH.");
  if (c.d.isCaptureProduct) draft.notes.push("Created from a supplier capture — it has no marketplace analysis yet, so no competitor figures exist (none are invented).");
  if (c.d.evidence && !c.d.importedApplied && c.d.importedNote) draft.notes.push(c.d.importedNote);
}

export function productAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const d = data.dossiers.find((x) => x.productId === plan.productIds[0]);
  if (!d) {
    draft.headline = "That product isn't in your analysed products.";
    draft.unavailable.push(st("No stored analysis was found for the product you named — analyse it first or pick one of your products.", [], "warning"));
    return;
  }
  const c = buildCase(d, pool, data);
  applyCase(draft, c);
  const v = { ...c.verdict, productId: d.productId, subject: d.title };
  draft.format = "structured";

  switch (plan.intent) {
    case "EXPLAIN_VERDICT": {
      const cls = d.classification;
      draft.verdict = v;
      draft.headline = cls ? `Why “${d.title}” is ${v.label}${cls.code === "SELL" && v.code !== "SELL" && v.code !== "STRONG_SELL" ? " — the scores alone would support SELL, but something below holds it back" : ""}` : `“${d.title}” hasn't been scored yet — ${v.label}`;
      draft.why = [...c.verdict.reasons, ...(cls?.supports ?? []).map((s) => st(`Supports: ${s}`, [c.ids.classification, c.ids.opportunity], "positive")), ...keyFacts(c)];
      draft.risks = [...concernStatements(c), ...crossStatements(c, ["warns", "contradiction"]), ...c.verdict.blockers];
      draft.opportunity = crossStatements(c, ["supports"]);
      draft.missing = missingStatements(c);
      draft.next = [...(cls?.checks ?? []).slice(0, 3).map((x) => st(`Check: ${x}`, [c.ids.classification])), ...nextActions(c)].slice(0, 4);
      draft.followUps = ["What would make this product become SELL?", "What evidence would change your mind?", "What changed since my last analysis?"];
      break;
    }
    case "IMPROVE_SCORE": {
      draft.verdict = v;
      const comps = (["demand", "competition", "profitability", "risk", "momentum", "dataConfidence"] as const).map((k) => ({ k, s: d.scores[k] }));
      const weakest = comps
        .map((x) => ({ ...x, eff: x.s.score === null ? -1 : x.k === "competition" || x.k === "risk" ? 100 - x.s.score : x.s.score }))
        .sort((a, b) => a.eff - b.eff)
        .slice(0, 3);
      draft.headline = `What would move “${d.title}” beyond ${v.label}`;
      draft.why = weakest.map((w) => st(`${w.k === "dataConfidence" ? "Data confidence" : w.k[0].toUpperCase() + w.k.slice(1)} is ${w.s.score === null ? "unscored" : `${w.s.score}/100`}${w.s.summary ? ` — ${w.s.summary}` : ""}`, [c.ids[w.k]], "warning"));
      if (d.historicalSalesUnavailable) draft.why.push(st("Without sold data the opportunity score is capped at 60 and can't reach SELL on its own.", [c.ids.salesAvailability, c.ids.opportunity], "warning"));
      draft.opportunity = c.verdict.upgradeIf.map((u) => st(`Would raise it: ${u}`, [c.ids.opportunity], "positive"));
      draft.risks = c.verdict.downgradeIf.map((u) => st(`Would lower it (what would change my mind): ${u}`, [c.ids.opportunity], "warning"));
      draft.missing = missingStatements(c);
      draft.next = nextActions(c);
      draft.followUps = ["What evidence am I missing before making this decision?", "Why is this product marked " + (d.classification?.code ?? "INSUFFICIENT_DATA").replace(/_/g, " ") + "?"];
      break;
    }
    case "MISSING_EVIDENCE": {
      draft.verdict = v;
      const t = evidenceChecklist(c);
      draft.tables.push(t.table);
      const missingRows = t.missing;
      draft.headline = missingRows.length ? `${missingRows.length} gap${missingRows.length === 1 ? "" : "s"} in the evidence for “${d.title}”` : `The evidence for “${d.title}” covers every category Arbitra tracks`;
      draft.missing = missingRows.map((m) => st(`${m.label}: ${m.how}`, [], "warning"));
      draft.why = keyFacts(c);
      draft.next = nextActions(c);
      draft.followUps = ["What would make this product become SELL?", "Why?"];
      break;
    }
    case "WHAT_CHANGED": {
      draft.format = "simple";
      const h = d.history;
      if (h.count < 2 || (!h.changes.length && !h.classificationChange)) {
        draft.headline = h.count < 2 ? `Only one observation of “${d.title}” so far — nothing to compare yet` : `No tracked values changed for “${d.title}” between the last two observations`;
        if (h.count < 2) draft.unavailable.push(st("Change history starts at Arbitra's first observation of a product and is never back-filled. Re-analyse it or capture new data to create a second observation.", [c.ids.history]));
      } else {
        draft.headline = `${h.changes.length} change${h.changes.length === 1 ? "" : "s"} for “${d.title}” since ${day(h.previousAt)}`;
        draft.tables.push({
          title: `Changes between ${day(h.previousAt)} and ${day(h.latest)}`,
          columns: ["Before", "After"],
          rows: h.changes.map((ch, i) => ({ label: ch.label, cells: [{ display: fmt(ch.before, ch.kind, d.currency), evidenceId: c.ids.changes[i] ?? null, inferred: true }, { display: fmt(ch.after, ch.kind, d.currency), evidenceId: c.ids.changes[i] ?? null, inferred: true }] })),
          note: "From the two latest stored observations (demo and real data are never compared).",
        });
        if (h.classificationChange) draft.why.push(st(`Classification changed from ${h.classificationChange.before ?? "none"} to ${h.classificationChange.after ?? "none"}.`, [c.ids.classification, c.ids.history]));
      }
      draft.why.push(...signalStatements(c, "negative"), ...signalStatements(c, "positive"));
      draft.verdict = v;
      draft.followUps = ["Why?", "What would make this score higher?"];
      break;
    }
    case "PROFIT_ANALYSIS": {
      const p = d.profit;
      draft.headline = p.marginPct === null ? `Profit for “${d.title}” can't be calculated yet` : `“${d.title}”: about ${money(p.netProfit, d.currency)} net per sale (${pct(p.marginPct)} margin)`;
      draft.tables.push({
        title: "Profit per sale (your fee settings)",
        columns: ["Value", "Source"],
        rows: [
          { label: "Supplier price", cells: [{ display: money(p.supplierPrice, d.currency), evidenceId: c.ids.supplierPrice }, { display: pool.get(c.ids.supplierPrice ?? "")?.source ?? "unavailable", evidenceId: null }] },
          { label: "Selling price used", cells: [{ display: money(p.salePrice, d.currency), evidenceId: c.ids.salePrice }, { display: SALE_BASIS_LABEL[p.salePriceBasis], evidenceId: null }] },
          { label: "Estimated net profit", cells: [{ display: money(p.netProfit, d.currency), evidenceId: c.ids.netProfit, inferred: true }, { display: "Calculation", evidenceId: null }] },
          { label: "Margin", cells: [{ display: pct(p.marginPct), evidenceId: c.ids.margin, inferred: true }, { display: "Calculation", evidenceId: null }] },
          { label: "ROI", cells: [{ display: pct(p.roiPct), evidenceId: c.ids.margin, inferred: true }, { display: "Calculation", evidenceId: null }] },
          { label: "Break-even price", cells: [{ display: money(p.breakEven, d.currency), evidenceId: c.ids.margin, inferred: true }, { display: "Calculation", evidenceId: null }] },
          { label: "Minimum viable price", cells: [{ display: money(p.minViable, d.currency), evidenceId: c.ids.minViable, inferred: true }, { display: "Meets your minimum profit and margin", evidenceId: null }] },
          { label: "Risk-adjusted profit", cells: [{ display: money(p.riskAdjusted, d.currency), evidenceId: c.ids.riskAdjusted, inferred: true }, { display: "After your return reserve", evidenceId: null }] },
        ],
        note: "What-if calculations from stored prices — not a forecast. Asking prices are labelled as asking prices.",
      });
      draft.why = crossStatements(c, ["supports", "neutral", "warns"]).filter((s) => /margin|spread|price|profit/i.test(s.text));
      draft.risks = [...p.warnings.map((w) => st(w, [c.ids.margin], "warning")), ...crossStatements(c, ["warns"]).filter((s) => /risk/i.test(s.text))];
      draft.missing = p.missing.map((m) => st(`${m} — unavailable.`, [], "warning"));
      draft.assumptions.push(...p.assumptions);
      draft.next = p.marginPct === null ? [st("Capture the supplier page and import eBay Product Research (sold prices) so the margin can be calculated.", [c.ids.supplierPrice, c.ids.salePrice])] : nextActions(c);
      draft.followUps = ["Which products have good margins but unacceptable risk?", "What supplier price changes matter?"];
      break;
    }
    case "RISK_ANALYSIS": {
      draft.verdict = v;
      const risks = [...concernStatements(c), ...crossStatements(c, ["warns", "contradiction"]), ...signalStatements(c, "negative")];
      draft.headline = risks.length ? `${risks.length} risk${risks.length === 1 ? "" : "s"} found for “${d.title}” (risk score ${score(d.scores.risk.score)})` : `No specific risks found for “${d.title}” in the stored evidence`;
      draft.risks = risks;
      draft.why = [st(`Risk score ${score(d.scores.risk.score)}${d.scores.risk.summary ? ` — ${d.scores.risk.summary}` : ""}`, [c.ids.risk]), ...c.verdict.reasons];
      draft.missing = missingStatements(c);
      draft.next = nextActions(c);
      draft.assumptions.push("Product checks are keyword heuristics on the product's own title, category and specifications — not legal advice.");
      draft.followUps = ["Which products should I avoid?", "What reviews reveal recurring customer pain points?"];
      break;
    }
    default: {
      // PRODUCT_VERDICT (and fact questions about a product)
      draft.verdict = v;
      const heldBack = d.classification?.code === "SELL" && v.code !== "SELL" && v.code !== "STRONG_SELL" && c.verdict.blockers.length;
      draft.headline = heldBack
        ? `“${d.title}”: ${v.label} — classified SELL, but ${trimSentence(c.verdict.blockers[0].text).replace(/^[A-Z]/, (x) => x.toLowerCase())}`
        : `“${d.title}”: ${v.label}${c.verdict.reasons[0] ? ` — ${trimSentence(c.verdict.reasons[0].text)}` : ""}`;
      draft.why = [...c.verdict.reasons, ...keyFacts(c)];
      draft.risks = [...concernStatements(c), ...crossStatements(c, ["warns", "contradiction"]), ...signalStatements(c, "negative"), ...c.verdict.blockers];
      draft.opportunity = [...crossStatements(c, ["supports"]), ...signalStatements(c, "positive")];
      draft.missing = missingStatements(c);
      draft.next = nextActions(c);
      draft.followUps = ["Why?", "What would make this score higher?", "What evidence would change your mind?", "Compare against previous analysis."];
    }
  }
  // External Intelligence (stored observations only): context with its limits stated — it never
  // changes the verdict, the scores or the analyst's confidence.
  if (data.external && ["PRODUCT_VERDICT", "EXPLAIN_VERDICT", "PROFIT_ANALYSIS", "RISK_ANALYSIS", "MISSING_EVIDENCE"].includes(plan.intent)) {
    const mismatch = currencyMismatch(d, data.currency);
    const x = externalStatements(pool, itemsFor(data.external, d.productId, true), { subject: d.title, supplierCurrency: mismatch?.from ?? null, currency: mismatch?.to ?? null, notCollected: plan.intent === "MISSING_EVIDENCE" ? data.external.notCollected : [] });
    if (plan.intent === "PROFIT_ANALYSIS") {
      draft.why.push(...x.profit);
      draft.missing.push(...x.missing.filter((m) => m.text.includes("reference rate")));
      if (mismatch) draft.risks.push(st(`The supplier price was captured in ${mismatch.from} but the product sells in ${mismatch.to} — treat the margin as indicative until the cost is converted.`, [c.ids.supplierPrice].filter((id): id is string => Boolean(id)), "warning"));
    } else if (plan.intent === "RISK_ANALYSIS") {
      draft.risks.push(...x.risks);
    } else if (plan.intent === "MISSING_EVIDENCE") {
      draft.missing.push(...x.missing);
    } else {
      draft.why.push(...x.context, ...x.reference);
      draft.risks.push(...x.risks);
    }
  }
  draft.risks = dedupe(draft.risks);
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

export function compareProductsAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const cases = plan.productIds.map((id) => data.dossiers.find((d) => d.productId === id)).filter((d): d is NonNullable<typeof d> => Boolean(d)).map((d) => buildCase(d, pool, data));
  if (cases.length < 2) {
    draft.headline = "I need at least two of your analysed products to compare.";
    draft.unavailable.push(st(cases.length ? `Only “${cases[0].d.title}” matched — name another product.` : "None of the products you named matched your analysed products.", [], "warning"));
    return;
  }
  draft.format = "structured";
  draft.products = cases.map((c) => ({ productId: c.d.productId, title: c.d.title }));
  draft.isDemo = cases.every((c) => c.d.isDemo);
  const ranked = [...cases].sort((a, b) => VERDICT_RANK[b.verdict.code] - VERDICT_RANK[a.verdict.code] || b.confidence.score - a.confidence.score || (b.d.opportunity.score ?? -1) - (a.d.opportunity.score ?? -1));
  const best = ranked[0];
  const ready = VERDICT_RANK[best.verdict.code] >= VERDICT_RANK.WATCH;
  draft.headline = ready
    ? `“${best.d.title}” is the strongest on the evidence (${best.verdict.label}, confidence ${best.confidence.score}/100)`
    : `None of these is ready — “${best.d.title}” is closest (${best.verdict.label})`;
  draft.verdict = { ...best.verdict, productId: best.d.productId, subject: best.d.title };
  const lead = (vals: Array<number | null>, rule: "highest" | "lowest") => {
    const known = vals.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
    if (known.length < 2) return new Set<number>();
    const target = rule === "highest" ? Math.max(...known.map((x) => x.v)) : Math.min(...known.map((x) => x.v));
    const leaders = known.filter((x) => x.v === target).map((x) => x.i);
    return new Set(leaders.length === known.length ? [] : leaders);
  };
  const row = (label: string, cells: Array<{ display: string; evidenceId: string | null; inferred?: boolean }>, vals?: Array<number | null>, rule?: "highest" | "lowest") => {
    const leaders = vals && rule ? lead(vals, rule) : new Set<number>();
    return { label, cells: cells.map((cl, i) => ({ ...cl, leader: leaders.has(i) })) };
  };
  const table: AnswerTable = {
    title: "Side by side",
    columns: cases.map((c) => c.d.title),
    rows: [
      row("Decision", cases.map((c) => ({ display: c.verdict.label, evidenceId: c.ids.classification })), cases.map((c) => VERDICT_RANK[c.verdict.code]), "highest"),
      row("Evidence strength", cases.map((c) => ({ display: STRENGTH_LABELS[c.strength.strength], evidenceId: null }))),
      row("Opportunity", cases.map((c) => ({ display: score(c.d.opportunity.score), evidenceId: c.ids.opportunity, inferred: true })), cases.map((c) => c.d.opportunity.score), "highest"),
      row("Analyst confidence", cases.map((c) => ({ display: `${c.confidence.score}/100`, evidenceId: null })), cases.map((c) => c.confidence.score), "highest"),
      row("Demand evidence", cases.map((c) => ({ display: c.d.historicalSalesUnavailable ? "UNAVAILABLE" : salesEvidenceText(c.d.salesEvidence), evidenceId: c.ids.salesAvailability }))),
      row("Competing sellers", cases.map((c) => ({ display: num(c.d.market.uniqueSellers), evidenceId: c.ids.uniqueSellers })), cases.map((c) => c.d.market.uniqueSellers), "lowest"),
      row("Estimated margin", cases.map((c) => ({ display: pct(c.d.profit.marginPct), evidenceId: c.ids.margin, inferred: true })), cases.map((c) => c.d.profit.marginPct), "highest"),
      row("Selling price basis", cases.map((c) => ({ display: c.d.profit.salePriceBasis.replace(/_/g, " "), evidenceId: c.ids.salePrice }))),
      row("Risk", cases.map((c) => ({ display: score(c.d.scores.risk.score), evidenceId: c.ids.risk, inferred: true })), cases.map((c) => c.d.scores.risk.score), "lowest"),
      row("Momentum", cases.map((c) => ({ display: score(c.d.scores.momentum.score), evidenceId: c.ids.momentum, inferred: true })), cases.map((c) => c.d.scores.momentum.score), "highest"),
      row("Reviews", cases.map((c) => ({ display: c.d.evidence?.reviews?.averageRating != null ? `${c.d.evidence.reviews.averageRating.toFixed(1)}★` : "not captured", evidenceId: c.ids.reviewRating })), cases.map((c) => c.d.evidence?.reviews?.averageRating ?? null), "highest"),
      row("Contradictions", cases.map((c) => ({ display: String(c.contradictions.length), evidenceId: null })), cases.map((c) => c.contradictions.length), "lowest"),
    ],
    note: "Leaders are only marked when at least two products have a value. Missing values never count as zero.",
  };
  draft.tables.push(table);
  draft.why = ranked.map((c) => st(`${c.d.title}: ${c.verdict.label} — ${trimSentence(c.verdict.reasons[0]?.text ?? c.d.opportunity.summary)}`, c.verdict.reasons[0]?.evidenceIds ?? [c.ids.opportunity], VERDICT_RANK[c.verdict.code] >= VERDICT_RANK.SELL ? "positive" : VERDICT_RANK[c.verdict.code] <= VERDICT_RANK.AVOID ? "negative" : "neutral"));
  draft.risks = cases.flatMap((c) => crossStatements(c, ["warns", "contradiction"]).slice(0, 2).map((s) => ({ ...s, text: `${c.d.title} — ${s.text}` })));
  draft.opportunity = cases.flatMap((c) => crossStatements(c, ["supports"]).slice(0, 2).map((s) => ({ ...s, text: `${c.d.title} — ${s.text}` })));
  draft.missing = cases.flatMap((c) => c.missingCritical.map((m) => st(`${c.d.title}: ${m} — unavailable.`, [], "warning")));
  draft.next = nextActions(best).slice(0, 2);
  draft.cross = cases.flatMap((c) => c.cross);
  draft.contradictions = cases.flatMap((c) => c.contradictions);
  draft.reasoning = cases.flatMap((c) => reasoningFromCase(c).slice(0, 4).map((r) => ({ ...r, factor: `${c.d.title}: ${r.factor}` })));
  const evidence = pool.all().filter((e) => cases.some((c) => c.d.productId === e.productId));
  draft.confidence = analystConfidence({ evidence, contradictions: draft.contradictions.length, missingCritical: [...new Set(cases.flatMap((c) => c.missingCritical))], now: data.now, isDemo: draft.isDemo });
  if (cases.some((c) => c.d.isDemo) && !draft.isDemo) draft.notes.push("Some compared products use DEMO data — they are never treated as real.");
  if (cases.every((c) => c.d.isDemo)) draft.notes.push("All compared products use DEMO data — the comparison illustrates the method, not the real market.");
  draft.followUps = [`Why is ${best.d.title} ahead?`, "What evidence am I missing before making this decision?"];
}

// ---------------------------------------------------------------------------

function evidenceChecklist(c: ProductCase): { table: AnswerTable; missing: Array<{ label: string; how: string }> } {
  const { d, ids } = c;
  const ev = d.evidence;
  const rows: Array<{ label: string; have: boolean; detail: string; id: string | null; how: string }> = [
    { label: "Sold-data demand", have: !d.historicalSalesUnavailable, detail: d.historicalSalesUnavailable ? "UNAVAILABLE" : salesEvidenceText(d.salesEvidence), id: ids.salesAvailability, how: "Import eBay Product Research for this product's search, or your Seller Hub orders." },
    { label: "eBay Product Research", have: Boolean(ev?.research), detail: ev?.research ? `“${ev.research.query}”, ${day(ev.research.observedAt)}` : "not imported", id: ids.researchSellThrough ?? ids.researchAvgSold, how: "Data Inbox → Product Research (copy the figures from Seller Hub)." },
    { label: "Supplier capture", have: Boolean(ev?.supplier), detail: ev?.supplier ? `${ev.supplier.supplier}, ${day(ev.supplier.observedAt)}` : "none", id: ids.supplierStock, how: "Capture the supplier page with the Browser Companion." },
    { label: "Supplier price", have: d.profit.supplierPrice !== null, detail: money(d.profit.supplierPrice, d.currency), id: ids.supplierPrice, how: "Capture the supplier page, or enter it on the product page." },
    { label: "Selling price", have: d.profit.salePrice !== null, detail: d.profit.salePrice !== null ? `${money(d.profit.salePrice, d.currency)} (${d.profit.salePriceBasis.replace(/_/g, " ")})` : "none", id: ids.salePrice, how: "Import Product Research (sold prices) or capture competitor listings." },
    { label: "Competition", have: d.market.uniqueSellers !== null || ev?.research?.sellerCount != null, detail: d.market.uniqueSellers !== null && (d.market.competitorCount ?? 0) > 0 ? `${d.market.uniqueSellers} sellers on matched listings` : ev?.research?.sellerCount != null ? `${ev.research.sellerCount} sellers (Product Research search)` : d.market.uniqueSellers !== null ? `${d.market.uniqueSellers} sellers` : "unknown", id: ids.uniqueSellers ?? ids.researchSellers, how: "Product Research seller count, or competitor listings." },
    { label: "Reviews", have: Boolean(ev?.reviews), detail: ev?.reviews ? `${ev.reviews.sourceDomain}, ${day(ev.reviews.observedAt)}` : "not captured", id: ids.reviewRating, how: "Capture the product page (with review excerpts) using the Browser Companion." },
    { label: "Google Trends", have: Boolean(ev?.trend), detail: ev?.trend ? `“${ev.trend.keyword}”` : "not imported", id: ids.trend, how: "Export the term from Google Trends and import the CSV (search interest only)." },
    { label: "Your own sales / listing", have: Boolean(ev?.ownSales || d.ownListing), detail: ev?.ownSales ? `${ev.ownSales.unitsTotal} units` : d.ownListing ? "listing report" : "none linked", id: ids.ownUnits ?? ids.ownConversion, how: "Import Seller Hub orders / listings reports (custom label = the product's ASIN or id links them)." },
    { label: "Observation history", have: d.history.count >= 2, detail: `${d.history.count} observation${d.history.count === 1 ? "" : "s"}`, id: ids.history, how: "Re-analyse or capture again over time — history is never back-filled." },
  ];
  return {
    table: { title: "Evidence checklist", columns: ["Status", "Detail"], rows: rows.map((r) => ({ label: r.label, cells: [{ display: r.have ? "available" : "MISSING", evidenceId: r.have ? r.id : null }, { display: r.detail, evidenceId: r.have ? r.id : null }] })), note: "Provenance of each item is shown on its evidence card." },
    missing: rows.filter((r) => !r.have).map((r) => ({ label: r.label, how: r.how })),
  };
}

function fmt(v: number | null, kind: "score" | "money" | "pct" | "count", currency: string): string {
  if (v === null) return "unavailable";
  if (kind === "money") return money(v, currency);
  if (kind === "pct") return pct(v);
  if (kind === "score") return score(v);
  return num(v);
}

function trimSentence(s: string): string {
  const t = reasonSubstance(s);
  return t.length > 140 ? `${t.slice(0, 137)}…` : t;
}

export { VERDICT_RANK, VERDICT_LABELS };
