import type { SellerDossier } from "@/lib/intelligence/seller-intel";
import { OWN_STORE_LABEL } from "@/lib/ingestion/own-business";
import { analystConfidence } from "./confidence";
import { st, type Draft } from "./case";
import type { AnalystData, SellerBrief } from "./data";
import type { AnalystPlan } from "./planner";
import { EvidencePool, day, money, num, pct, provenanceForSource, score, sourceLabel } from "./provenance";
import type { AnswerTable, ProvenanceClass } from "./types";

/** Seller, seller-comparison, seller-vs-you and own-store answers (pure). */

export interface SellerIds {
  feedback: string | null;
  listings: string;
  strength: string;
  threat: string;
  aggressiveness: string;
  positioning: string | null;
  shipping: string | null;
  overlap: string;
  activity: string;
  categories: string | null;
  performance: string;
}

export function sellerEvidence(b: SellerBrief, pool: EvidencePool): SellerIds {
  const d = b.dossier;
  const k = (x: string) => `s:${d.sellerKey}:${x}`;
  const prov: ProvenanceClass = d.isDemo ? "DEMO" : provenanceForSource(d.identity.source);
  const derived: ProvenanceClass = d.isDemo ? "DEMO" : "INFERRED";
  const base = { subject: d.identity.username, sellerKey: d.sellerKey, href: `/sellers/${d.sellerKey}`, observedAt: d.provenance.lastObservedAt };
  const src = `${sourceLabel(d.identity.source)} — listings in your research`;
  const sc = (key: string, label: string, s: { score: number | null; summary: string }) => pool.add({ ...base, id: k(key), kind: "seller", provenance: derived, source: "Arbitra seller intelligence (from your research)", field: label, value: s.score, display: score(s.score), note: s.summary || null });
  return {
    feedback: pool.addKnown({ ...base, id: k("feedback"), kind: "seller", provenance: prov, source: src, field: "Feedback score", value: d.feedback.score, display: `${num(d.feedback.score)}${d.feedback.percentage !== null ? ` (${pct(d.feedback.percentage)} positive)` : ""}` }),
    listings: pool.add({ ...base, id: k("listings"), kind: "seller", provenance: prov, source: src, field: "Active listings seen in your research", value: d.activeResearchedListings.count, display: num(d.activeResearchedListings.count), note: d.activeResearchedListings.label }),
    strength: sc("strength", "Seller strength", d.sellerStrength),
    threat: sc("threat", "Threat to you", d.threatScore),
    aggressiveness: sc("aggressiveness", "Pricing aggressiveness", d.pricingAggressiveness),
    positioning: d.pricePositioning ? pool.add({ ...base, id: k("positioning"), kind: "seller", provenance: derived, source: "Seller price ÷ market median on matched products", field: "Price positioning", value: d.pricePositioning.pct, display: `${d.pricePositioning.pct >= 0 ? "+" : ""}${d.pricePositioning.pct}% vs market (${d.pricePositioning.label})`, note: d.pricePositioning.text }) : null,
    shipping: d.shippingStrategy ? pool.add({ ...base, id: k("shipping"), kind: "seller", provenance: prov, source: src, field: "Listings with free postage", value: Math.round(d.shippingStrategy.freeShare * 100), display: `${Math.round(d.shippingStrategy.freeShare * 100)}% of ${d.shippingStrategy.knownCount} with known postage`, note: d.shippingStrategy.text }) : null,
    overlap: pool.add({ ...base, id: k("overlap"), kind: "seller", provenance: derived, source: "Arbitra product matching (your research)", field: "Your products this seller competes on", value: d.productOverlap.matchedProductCount, display: num(d.productOverlap.matchedProductCount), note: d.productOverlap.label }),
    activity: pool.add({ ...base, id: k("activity"), kind: "seller", provenance: derived, source: "Arbitra seller observations over time", field: "Observed activity", value: d.observedActivity.changeTracking ? d.observedActivity.label : null, display: d.observedActivity.label, note: d.observedActivity.notes.join(" ") || null }),
    categories: d.categoryConcentration ? pool.add({ ...base, id: k("categories"), kind: "seller", provenance: prov, source: src, field: "Category focus", value: d.categoryConcentration.label, display: d.categoryConcentration.text }) : null,
    performance: pool.add({ ...base, id: k("performance"), kind: "seller", provenance: b.performance.mode === "insufficient" ? "UNAVAILABLE" : b.performance.mode === "estimated" ? "INFERRED" : prov, source: "Seller product performance", field: "Best / weakest products", value: b.performance.mode === "insufficient" ? null : b.performance.labels.best, display: b.performance.mode === "insufficient" ? "HISTORICAL SALES DATA UNAVAILABLE" : `${b.performance.labels.best} (${b.performance.evidence ?? ""})`, note: b.performance.message }),
  };
}

function finish(draft: Draft, data: AnalystData, pool: EvidencePool, sellerKeys: string[], extraMissing: string[] = []) {
  const evidence = pool.all().filter((e) => (e.sellerKey && sellerKeys.includes(e.sellerKey)) || e.provenance === "OWN_STORE_VERIFIED");
  draft.confidence = analystConfidence({ evidence, contradictions: draft.contradictions.length, missingCritical: extraMissing, now: data.now, isDemo: draft.isDemo });
}

export function sellerAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const b = data.sellers.find((s) => s.dossier.sellerKey === plan.sellerKeys[0]);
  if (!b) {
    draft.headline = "That seller isn't in your research.";
    draft.unavailable.push(st("Seller analysis only covers sellers that appear in your own research (matched competitors or sellers you researched).", [], "warning"));
    return;
  }
  const d = b.dossier;
  const ids = sellerEvidence(b, pool);
  draft.format = "structured";
  draft.isDemo = d.isDemo;
  draft.sellers = [{ sellerKey: d.sellerKey, username: d.identity.username }];
  draft.headline = `${d.identity.username}: threat ${score(d.threatScore.score)}, strength ${score(d.sellerStrength.score)}${d.pricePositioning ? `, prices ${d.pricePositioning.label}` : ""}`;
  draft.why = [
    st(`Strength ${score(d.sellerStrength.score)} — ${d.sellerStrength.summary}`, [ids.strength, ids.feedback, ids.listings]),
    st(`Threat to you ${score(d.threatScore.score)} — ${d.threatScore.summary}`, [ids.threat, ids.overlap]),
    ...d.summary.slice(0, 3).map((s) => st(s, [ids.listings, ids.strength])),
  ];
  if (d.pricePositioning) draft.why.push(st(d.pricePositioning.text, [ids.positioning]));
  if (d.shippingStrategy) draft.why.push(st(d.shippingStrategy.text, [ids.shipping]));
  if (d.categoryConcentration) draft.why.push(st(d.categoryConcentration.text, [ids.categories]));
  if ((d.pricingAggressiveness.score ?? 0) >= 60) draft.risks.push(st(`Aggressive pricing (${score(d.pricingAggressiveness.score)}): ${d.pricingAggressiveness.summary}`, [ids.aggressiveness], "warning"));
  if (d.productOverlap.matchedProductCount > 0) draft.risks.push(st(`Competes on ${d.productOverlap.matchedProductCount} of your products.`, [ids.overlap], "warning"));
  if (d.pricePositioning?.label === "premium") draft.opportunity.push(st("They price above the market median — room to compete on price where your margin allows.", [ids.positioning], "positive"));
  if (d.shippingStrategy && d.shippingStrategy.freeShare < 0.5) draft.opportunity.push(st("Most of their listings charge postage — free postage could be a differentiator.", [ids.shipping], "positive"));
  if (b.performance.mode === "insufficient") draft.unavailable.push(st(`Their best-selling products: ${b.performance.message ?? "HISTORICAL SALES DATA UNAVAILABLE"} — Arbitra never ranks products by sales it doesn't have.`, [ids.performance]));
  else draft.why.push(st(`${b.performance.labels.best}: ${b.performance.best.slice(0, 3).map((p) => p.title).join("; ") || "none"} (${b.performance.evidence ?? "evidence"} data).`, [ids.performance]));
  if (!d.observedActivity.changeTracking) draft.missing.push(st("Only one observation of this seller — additions, removals and growth need a second seller-research run.", [ids.activity], "warning"));
  draft.unavailable.push(st("Their revenue, profit and conversion rate aren't visible to Arbitra and are never estimated.", []));
  draft.next.push(st("Research them again in a week to start tracking changes, or compare them with another seller.", [ids.activity]));
  draft.reasoning = [
    { factor: "Seller strength", effect: "neutral", detail: d.sellerStrength.summary, evidenceIds: [ids.strength] },
    { factor: "Threat to you", effect: (d.threatScore.score ?? 0) >= 60 ? "lowers" : "neutral", detail: d.threatScore.summary, evidenceIds: [ids.threat] },
  ];
  if (d.isDemo) draft.notes.push("This seller comes from DEMO data — not a real eBay seller.");
  finish(draft, data, pool, [d.sellerKey], d.observedActivity.changeTracking ? [] : ["Repeated seller observations"]);
  draft.followUps = ["What is this seller doing better than me?", "Compare these sellers."];
}

export function compareSellersAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const comp = data.sellerComparison;
  if (!comp || comp.sellers.length < 2) {
    draft.headline = "I need at least two sellers from your research to compare.";
    draft.unavailable.push(st(plan.sellerKeys.length ? "Only one of the sellers you named is in your research." : "Name two or more sellers (their eBay usernames) from your research.", [], "warning"));
    return;
  }
  draft.format = "structured";
  draft.isDemo = comp.isDemo;
  draft.sellers = comp.sellers.map((s) => ({ sellerKey: s.sellerKey, username: s.username }));
  for (const b of data.sellers) sellerEvidence(b, pool);
  const table: AnswerTable = {
    title: "Seller comparison",
    columns: comp.sellers.map((s) => s.username),
    rows: comp.rows.map((r) => ({
      label: r.label,
      cells: r.cells.map((c, i) => {
        const sk = comp.sellers[i].sellerKey;
        const id = c.value === null ? null : pool.add({ id: `s:${sk}:cmp:${r.key}`, kind: "seller_comparison", provenance: comp.sellers[i].isDemo ? "DEMO" : r.format === "score" ? "INFERRED" : "MARKETPLACE_API", source: "Arbitra seller comparison (your research)", subject: comp.sellers[i].username, sellerKey: sk, field: r.label, value: c.value, display: r.format === "money" ? money(c.value, "GBP") : c.display, href: `/sellers/${sk}` });
        return { display: r.format === "money" && c.value !== null ? money(c.value, "GBP") : c.display, evidenceId: id, inferred: r.format === "score", leader: r.leaders.includes(i) };
      }),
    })),
    note: comp.notes.join(" ") || null,
  };
  draft.tables.push(table);
  const strongest = [...data.sellers].sort((a, b) => (b.dossier.sellerStrength.score ?? -1) - (a.dossier.sellerStrength.score ?? -1))[0];
  draft.headline = strongest ? `${strongest.dossier.identity.username} is the strongest of ${comp.sellers.length} sellers on your evidence (strength ${score(strongest.dossier.sellerStrength.score)})` : `Comparison of ${comp.sellers.length} sellers`;
  draft.why = comp.summaries.map((s) => st(`${s.username}: ${s.text}${s.leads.length ? ` Leads on ${s.leads.join(", ")}.` : ""}`, [`s:${s.sellerKey}:strength`, `s:${s.sellerKey}:threat`].filter((id) => pool.has(id))));
  draft.missing = comp.summaries.filter((s) => s.missing.length).map((s) => st(`${s.username}: no data for ${s.missing.join(", ")}.`, [], "warning"));
  for (const o of comp.overlaps.filter((x) => x.sharedProducts.length)) draft.risks.push(st(`${o.aName} and ${o.bName} both compete on ${o.sharedProducts.map((p) => p.title).slice(0, 3).join("; ")}.`, [`s:${o.a}:overlap`, `s:${o.b}:overlap`].filter((id) => pool.has(id))));
  if (comp.isDemo) draft.notes.push("These sellers come from DEMO data.");
  finish(draft, data, pool, comp.sellers.map((s) => s.sellerKey));
  draft.followUps = ["What is this seller doing better than me?", "What are the biggest threats in my current product set?"];
}

export function sellerVsMeAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const b = data.sellers.find((s) => s.dossier.sellerKey === plan.sellerKeys[0]);
  if (!b) {
    draft.headline = "That seller isn't in your research.";
    draft.unavailable.push(st("Name a seller that appears in your research (a matched competitor or a seller you researched).", [], "warning"));
    return;
  }
  const d: SellerDossier = b.dossier;
  const ids = sellerEvidence(b, pool);
  const ob = data.ownBusiness;
  const ex = data.ownStoreExtras;
  draft.format = "structured";
  draft.isDemo = d.isDemo;
  draft.sellers = [{ sellerKey: d.sellerKey, username: d.identity.username }];
  const own = (id: string, field: string, value: number | null, display: string) => pool.addKnown({ id: `own:${id}`, kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: `Your Seller Hub reports (${OWN_STORE_LABEL})`, field, value, display, observedAt: ob?.period?.end ?? null, href: "/data?tab=sellerhub" });
  const better: string[] = [];
  if (!ob?.hasData) {
    draft.headline = `I can describe ${d.identity.username}, but not compare them with you yet`;
    draft.unavailable.push(st("Your own store data is unavailable — import Seller Hub orders and listings reports (Data Inbox → Seller Hub) to compare like for like.", [], "warning"));
  } else {
    // free postage
    if (d.shippingStrategy && ex?.freePostageSharePct != null) {
      const theirs = Math.round(d.shippingStrategy.freeShare * 100);
      const ownId = own("free-postage", "Your orders with free postage", ex.freePostageSharePct, `${Math.round(ex.freePostageSharePct)}% of ${ex.ordersWithPostageKnown} orders`);
      if (theirs > ex.freePostageSharePct + 10) better.push("free postage");
      draft.why.push(st(`Free postage: they offer it on ${theirs}% of listings; ${Math.round(ex.freePostageSharePct)}% of your orders had free postage.`, [ids.shipping, ownId], theirs > ex.freePostageSharePct + 10 ? "warning" : "neutral"));
    } else draft.unavailable.push(st("Free-postage comparison unavailable (no postage data on one side).", [ids.shipping]));
    // range / listings
    if (ex?.activeListings != null) {
      const ownId = own("listings", "Your active listings (latest listing report)", ex.activeListings, num(ex.activeListings));
      if (d.activeResearchedListings.count > ex.activeListings) better.push("listing range (in your research)");
      draft.why.push(st(`Range: ${d.activeResearchedListings.count} of their listings appear in your research; your latest listings report has ${ex.activeListings} active listings (not like-for-like — Arbitra only sees their listings that overlap your research).`, [ids.listings, ownId]));
    }
    // categories
    if (ob.categories.length && d.categories.length) {
      const mine = new Set(ob.categories.map((c) => c.category.toLowerCase()));
      const shared = d.categories.filter((c) => mine.has(c.name.toLowerCase())).map((c) => c.name);
      const ownId = own("categories", "Your categories with sales", ob.categories.length, `${ob.categories.length} categories`);
      draft.why.push(st(shared.length ? `You overlap in ${shared.slice(0, 3).join(", ")}.` : "No category overlap between their listings and your sold categories.", [ids.categories, ownId]));
    }
    // pricing
    if (d.pricePositioning) draft.why.push(st(`Pricing: they sit ${d.pricePositioning.pct >= 0 ? "+" : ""}${d.pricePositioning.pct}% vs the market median on ${d.pricePositioning.productsCompared} matched products${d.pricePositioning.label === "discount" ? " — undercutting" : ""}.`, [ids.positioning], d.pricePositioning.label === "discount" ? "warning" : "neutral"));
    if (d.pricePositioning?.label === "discount") better.push("lower prices on shared products");
    // feedback
    draft.unavailable.push(st(`Their feedback is ${num(d.feedback.score)}; yours isn't in your imported data, so feedback can't be compared.`, [ids.feedback]));
    draft.headline = better.length ? `${d.identity.username} leads you on ${better.join(", ")} — on the evidence available` : `No evidenced area where ${d.identity.username} clearly beats you`;
    for (const x of better) draft.next.push(st(`Close the gap on ${x} where your margin allows (check Profit Intelligence first).`, [ids.shipping ?? ids.positioning ?? ids.listings]));
  }
  draft.risks.push(st(`Threat to you ${score(d.threatScore.score)} — ${d.threatScore.summary}`, [ids.threat, ids.overlap], "warning"));
  draft.unavailable.push(st("Their sales, revenue and conversion aren't visible to Arbitra — the comparison uses only listing-level evidence.", []));
  if (d.isDemo) draft.notes.push("This seller comes from DEMO data, so the comparison with your real store is illustrative only.");
  finish(draft, data, pool, [d.sellerKey], ob?.hasData ? [] : ["Your own store data"]);
  draft.followUps = ["Analyse this seller.", "How is my store doing?"];
}

export function ownBusinessAnswer(_plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const ob = data.ownBusiness;
  draft.format = "structured";
  if (!ob?.hasData) {
    draft.headline = "No own-store data imported yet.";
    draft.unavailable.push(st("OWN STORE VERIFIED DATA comes from your Seller Hub reports. Import an orders report (and optionally listings, traffic and Promoted Listings reports) in the Data Inbox.", [], "warning"));
    draft.next.push(st("Data Inbox → Import data → drop your Seller Hub orders CSV (buyer details are removed on your device before upload).", []));
    draft.confidence = analystConfidence({ evidence: [], contradictions: 0, missingCritical: ["Seller Hub data"], now: data.now });
    return;
  }
  const t = ob.totals;
  const at = ob.period?.end ?? null;
  const add = (id: string, field: string, value: number | string | null, display: string, inferred = false, note: string | null = null) =>
    pool.addKnown({ id: `own:${id}`, kind: "own_store", provenance: inferred ? "INFERRED" : "OWN_STORE_VERIFIED", source: inferred ? "Calculated from your Seller Hub sales and your supplier captures" : `Your Seller Hub reports (${OWN_STORE_LABEL})`, field, value, display, observedAt: at, href: "/data?tab=sellerhub", note });
  const period = ob.period ? `${day(ob.period.start)} → ${day(ob.period.end)}` : "unknown period";
  const ids = {
    revenue: add("revenue", "Revenue", t.revenue, money(t.revenue, ob.currency)),
    units: add("units", "Units sold", t.units, num(t.units)),
    orders: add("orders", "Orders", t.orders, num(t.orders)),
    asp: add("asp", "Average selling price", t.avgSellingPrice, money(t.avgSellingPrice, ob.currency)),
    fees: add("fees", "eBay fees", t.ebayFees, money(t.ebayFees, ob.currency)),
    profit: add("profit", "Profit (lines with known cost)", t.profit, money(t.profit, ob.currency), true, `Covers ${Math.round(t.profitCoveragePct)}% of revenue — only lines whose unit cost is known from your supplier captures.`),
    margin: add("margin", "Margin (lines with known cost)", t.marginPct, pct(t.marginPct), true),
    velocity: ob.velocity ? add("velocity", "Units in the last 30 days of your data", ob.velocity.units30, `${num(ob.velocity.units30)} (${ob.velocity.perDay30.toFixed(2)}/day)`) : null,
    conversion: ob.conversion ? add("conversion", "Sales conversion", ob.conversion.salesConversionPct, pct(ob.conversion.salesConversionPct, 2)) : null,
    ctr: ob.conversion ? add("ctr", "Click-through rate", ob.conversion.clickThroughPct, pct(ob.conversion.clickThroughPct, 2)) : null,
    acos: ob.ads ? add("acos", "ACoS (ad fees ÷ attributed sales)", ob.ads.acosPct, pct(ob.ads.acosPct)) : null,
    period: add("period", "Data period", period, period),
  };
  draft.headline = `Your store: ${money(t.revenue, ob.currency)} revenue from ${num(t.units)} units (${period})`;
  draft.tables.push({
    title: `${OWN_STORE_LABEL} — ${period}`,
    columns: ["Value"],
    rows: [
      ["Revenue", money(t.revenue, ob.currency), ids.revenue],
      ["Units / orders", `${num(t.units)} / ${num(t.orders)}`, ids.units],
      ["Average selling price", money(t.avgSellingPrice, ob.currency), ids.asp],
      ["eBay fees", money(t.ebayFees, ob.currency), ids.fees],
      ["Profit (known-cost lines)", `${money(t.profit, ob.currency)} — covers ${Math.round(t.profitCoveragePct)}% of revenue`, ids.profit],
      ["Margin (known-cost lines)", pct(t.marginPct), ids.margin],
      ["Velocity", ob.velocity ? `${num(ob.velocity.units30)} units in 30 days to ${day(ob.velocity.windowEnd)}` : "unavailable", ids.velocity],
      ["Conversion / CTR", ob.conversion ? `${pct(ob.conversion.salesConversionPct, 2)} / ${pct(ob.conversion.clickThroughPct, 2)}` : "unavailable", ids.conversion],
      ["Ads ACoS / ROAS", ob.ads ? `${pct(ob.ads.acosPct)} / ${ob.ads.roas !== null ? ob.ads.roas.toFixed(2) : "unavailable"}` : "no ad report", ids.acos],
    ].map(([label, display, id]) => ({ label: label as string, cells: [{ display: display as string, evidenceId: (id as string | null) ?? null, inferred: label === "Profit (known-cost lines)" || label === "Margin (known-cost lines)" }] })),
    note: "Historical — as of your report dates, never live.",
  });
  draft.items = ob.products.slice(0, 6).map((p, i) => {
    const id = pool.add({ id: `own:product:${i}`, kind: "own_sales", provenance: "OWN_STORE_VERIFIED", source: `Your Seller Hub orders (${OWN_STORE_LABEL})`, subject: p.title, field: "Units / revenue", value: p.units, display: `${num(p.units)} units, ${money(p.revenue, ob.currency)}`, observedAt: p.lastSaleAt, href: "/data?tab=sellerhub" });
    return { productId: null, sellerKey: null, title: p.title, href: null, verdict: null, badges: [OWN_STORE_LABEL, ...(p.repeat ? ["REPEAT SELLER"] : [])], metrics: [{ label: "Units", display: num(p.units), evidenceId: id }, { label: "Revenue", display: money(p.revenue, ob.currency), evidenceId: id }, { label: "Profit", display: p.profit === null ? "cost unknown" : money(p.profit, ob.currency), evidenceId: id, inferred: p.profit !== null }], reason: st(`${p.orders} order${p.orders === 1 ? "" : "s"}, ${p.firstSaleAt.slice(0, 10)} → ${p.lastSaleAt.slice(0, 10)}${p.conversionPct !== null ? `, conversion ${pct(p.conversionPct, 2)}` : ""}.`, [id]) };
  });
  const m = ob.monthly;
  if (m.length >= 2) {
    const [prev, last] = m.slice(-2);
    const mid = pool.add({ id: "own:monthly", kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: `Your Seller Hub orders (${OWN_STORE_LABEL})`, field: "Monthly units", value: last.units, display: `${prev.month}: ${prev.units} → ${last.month}: ${last.units}`, observedAt: at });
    draft.why.push(st(`Units went from ${prev.units} (${prev.month}) to ${last.units} (${last.month}) — ${last.month} may be a partial month in your data.`, [mid], last.units >= prev.units ? "positive" : "warning"));
  }
  if (t.profitCoveragePct < 50) draft.missing.push(st(`Profit covers only ${Math.round(t.profitCoveragePct)}% of revenue — capture supplier pages for your other products so their costs are known.`, [ids.profit], "warning"));
  if (!ob.conversion) draft.missing.push(st("No listings/traffic report — conversion and click-through are unavailable.", [], "warning"));
  if (ob.stale) draft.risks.push(st("Your newest Seller Hub data is over 30 days old — import a fresh report.", [ids.period], "warning"));
  if (ob.ads?.acosPct != null && ob.ads.acosPct > 15) draft.risks.push(st(`Ad spend is ${pct(ob.ads.acosPct)} of attributed sales (ACoS) — check it against your margins.`, [ids.acos], "warning"));
  draft.notes.push(...ob.notes, "Measures YOUR store only — not the whole market.");
  draft.confidence = analystConfidence({ evidence: pool.all().filter((e) => e.id.startsWith("own:")), contradictions: 0, missingCritical: ob.conversion ? [] : ["Listing/traffic report"], now: data.now });
  draft.followUps = ["What should I sell this month?", "Which products deserve more research?"];
}
