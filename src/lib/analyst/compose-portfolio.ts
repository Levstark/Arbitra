import { buildCase, caseItem, st, type Draft, type ProductCase } from "./case";
import type { AnalystData } from "./data";
import type { AnalystPlan } from "./planner";
import { EvidencePool, day, num, pct } from "./provenance";
import type { AnswerItem, AnalystVerdict, Statement } from "./types";
import { VERDICT_RANK } from "./compose-product";

/**
 * Portfolio answers over all of the user's analysed products (pure): opportunities, avoid
 * list, momentum, seasonal, demand × competition, margin × risk, supplier changes, review
 * pain points, research gaps, today's priorities and threats. "Emerging" or "momentum" always
 * means within the user's own research — never a market-wide claim.
 */

const isUp = (v: AnalystVerdict) => VERDICT_RANK[v] >= VERDICT_RANK.WATCH;
const byStrength = (a: ProductCase, b: ProductCase) => VERDICT_RANK[b.verdict.code] - VERDICT_RANK[a.verdict.code] || b.confidence.score - a.confidence.score || (b.d.opportunity.score ?? -1) - (a.d.opportunity.score ?? -1);

function finishList(draft: Draft, data: AnalystData, pool: EvidencePool, cases: ProductCase[], included: ProductCase[]) {
  draft.format = "simple";
  draft.products = included.map((c) => ({ productId: c.d.productId, title: c.d.title }));
  draft.isDemo = cases.length > 0 && cases.every((c) => c.d.isDemo);
  draft.contradictions = included.flatMap((c) => c.contradictions);
  // confidence is computed by the composer from the evidence this answer actually cites
  void pool;
  if (data.portfolioSize > cases.length) draft.notes.push(`Looked at your ${cases.length} most recently analysed products (of ${data.portfolioSize}).`);
  if (draft.isDemo) draft.notes.push("All of these products use DEMO data — useful to learn the workflow, never real market evidence.");
  else if (cases.some((c) => c.d.isDemo)) draft.notes.push("Demo-data products are labelled DEMO and can't rank above WATCH.");
  draft.reasoning = (included.length ? included : cases).slice(0, 8).map((c) => ({ factor: c.d.title, effect: included.length ? (isUp(c.verdict.code) ? "raises" : "lowers") : "neutral", detail: `${c.verdict.label}${included.length ? "" : " — reviewed, not on this list"}: ${c.verdict.reasons[0]?.text ?? ""}`, evidenceIds: c.verdict.reasons[0]?.evidenceIds ?? [c.ids.opportunity] }));
}

function noProducts(draft: Draft) {
  draft.format = "simple";
  draft.headline = "You haven't analysed any products yet.";
  draft.unavailable.push(st("The analyst works only from your own research. Analyse a product (or capture one with the Browser Companion) and ask again.", [], "warning"));
  draft.next.push(st("Analyse a product from the Analyse page, or import data in the Data Inbox.", []));
}

const RADAR_VERDICT: Record<NonNullable<AnalystData["radar"]>["items"][number]["decision"], AnalystVerdict> = { SELL: "SELL", WATCH: "WATCH", AVOID: "AVOID", RESEARCH_REQUIRED: "RESEARCH_MORE" };

/** A radar candidate that isn't one of your products yet — what Arbitra saw, with its provenance. */
function radarItem(i: NonNullable<AnalystData["radar"]>["items"][number], pool: EvidencePool, currency: string): AnswerItem {
  const id = pool.add({
    id: `radar:${i.id}`,
    kind: "capture",
    provenance: i.sources.every((s) => /Product Research/.test(s)) ? "IMPORTED" : "DIRECTLY_OBSERVED",
    source: `Opportunity Radar — ${i.sources.join(", ")}`,
    field: "opportunity",
    value: i.labelText,
    display: i.labelText,
    subject: i.title,
    observedAt: i.latestAt,
    href: "/discover",
    note: i.why[0] ?? null,
  });
  const money = (n: number | null) => (n === null ? "not captured" : new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(n));
  return {
    productId: null,
    sellerKey: null,
    title: i.title,
    href: `/discover#candidate-${encodeURIComponent(i.id)}`,
    verdict: RADAR_VERDICT[i.decision],
    badges: [i.labelText, "NOT RESEARCHED YET"],
    metrics: [
      { label: "Demand", display: i.demand ?? "not measured", evidenceId: id },
      { label: "Typical sold price", display: money(i.soldPrice), evidenceId: id },
      { label: "Supplier price", display: money(i.supplierPrice), evidenceId: id },
      { label: "Est. profit", display: i.profit === null ? "not calculated yet" : `${money(i.profit)}${i.profitExcludes.length ? ` before ${i.profitExcludes.join(" and ")}` : ""}`, evidenceId: id, inferred: true },
    ],
    reason: st(i.why.join(" "), [id]),
  };
}

export function portfolioAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  const radarFinds = (data.radar?.items ?? []).filter((i) => !i.productId && (i.label === "PROMISING" || i.label === "WATCH"));
  if (!data.dossiers.length && plan.intent !== "SEASONAL" && !(plan.intent === "TOP_OPPORTUNITIES" && radarFinds.length)) return noProducts(draft);
  const cases = data.dossiers.map((d) => buildCase(d, pool, data));
  const byId = new Map(cases.map((c) => [c.d.productId, c]));

  switch (plan.intent) {
    case "TOP_OPPORTUNITIES": {
      const good = cases.filter((c) => isUp(c.verdict.code)).sort(byStrength).slice(0, 8);
      const finds = radarFinds.slice(0, 5);
      draft.items = [...good.map((c) => caseItem(c)), ...finds.map((i) => radarItem(i, pool, data.currency))];
      if (finds.length) {
        draft.next.push(st(`Open the Opportunity Radar and press RESEARCH THIS PRODUCT on ${finds.length === 1 ? "it" : "the strongest"} — Arbitra creates the product from what it already knows and reuses the eBay sales it was found in.`, []));
        draft.assumptions.push("Radar candidates come only from eBay searches, sellers' pages and supplier pages you captured — a sample, never the whole market. None is a STRONG OPPORTUNITY until it is researched as your product.");
      }
      if (good.length) {
        draft.headline = `${good.length} product${good.length === 1 ? "" : "s"} worth pursuing on current evidence — strongest: “${good[0].d.title}” (${good[0].verdict.label})${finds.length ? `; plus ${finds.length} promising candidate${finds.length === 1 ? "" : "s"} from your captures` : ""}`;
      } else if (finds.length) {
        draft.headline = `None of your researched products qualifies yet — the Opportunity Radar found ${finds.length} candidate${finds.length === 1 ? "" : "s"} in your captures. Strongest: “${finds[0].title}” (${finds[0].labelText})`;
      } else {
        const closest = [...cases].sort(byStrength).slice(0, 3);
        draft.headline = "No product qualifies as a current opportunity on the evidence you have.";
        draft.items = closest.map((c) => caseItem(c, st(`Closest: ${c.verdict.label}. Needs: ${c.verdict.upgradeIf[0] ?? c.missingCritical[0] ?? "more evidence"}`, [c.ids.opportunity, c.ids.salesAvailability])));
        draft.missing.push(st("To surface real opportunities Arbitra needs sold-data evidence (eBay Product Research or your own sales) and supplier captures.", [], "warning"));
      }
      seasonalHints(draft, data, cases, pool);
      finishList(draft, data, pool, cases, good.length ? good : draft.items.map((i) => byId.get(i.productId!)!).filter(Boolean));
      draft.followUps = ["Which products should I avoid?", "What should I investigate today?", "Which products deserve more research?"];
      break;
    }
    case "AVOID_LIST": {
      const bad = cases.filter((c) => c.verdict.code === "AVOID" || c.verdict.code === "STRONG_AVOID").sort((a, b) => VERDICT_RANK[a.verdict.code] - VERDICT_RANK[b.verdict.code]);
      draft.items = bad.map((c) => caseItem(c, st(`${c.verdict.label}: ${(c.d.classification?.concerns ?? []).slice(0, 3).map((x) => x.title).join("; ") || c.verdict.reasons[0]?.text || ""}`, [c.ids.classification, ...c.ids.concerns])));
      draft.headline = bad.length ? `Avoid ${bad.length} product${bad.length === 1 ? "" : "s"} on current evidence` : "No product is AVOID on the current evidence.";
      if (!bad.length) draft.why.push(st("AVOID needs independent concerns in two or more dimensions (at least one about the market or economics) — none of your products meets that bar.", []));
      const watchedBad = bad.filter((c) => c.d.watched);
      if (watchedBad.length) draft.risks.push(st(`${watchedBad.length} of them ${watchedBad.length === 1 ? "is" : "are"} on your watchlist.`, watchedBad.map((c) => c.ids.watched), "warning"));
      finishList(draft, data, pool, cases, bad);
      draft.followUps = ["What are the biggest threats in my current product set?", "Find my strongest current opportunities."];
      break;
    }
    case "MOMENTUM_UP":
    case "MOMENTUM_DOWN": {
      const up = plan.intent === "MOMENTUM_UP";
      const rows = cases
        .map((c) => {
          const sig = c.d.signals.filter((s) => (up ? s.severity === "positive" : s.severity === "warning" || s.severity === "critical"));
          const m = c.d.scores.momentum.score;
          const tr = c.d.evidence?.trend?.direction;
          const hit = sig.length > 0 || (m !== null && (up ? m >= 60 : m <= 40) && c.d.history.count >= 2) || (up ? tr === "rising" : tr === "falling");
          return { c, sig, m, tr, hit };
        })
        .filter((r) => r.hit)
        .sort((a, b) => (up ? (b.m ?? 0) - (a.m ?? 0) : (a.m ?? 100) - (b.m ?? 100)) || b.sig.length - a.sig.length)
        .slice(0, 8);
      draft.items = rows.map(({ c, sig, m, tr }) => {
        const parts = [m !== null ? `momentum ${m}/100` : null, tr && tr !== "insufficient" ? `Google search interest ${tr}` : null, ...sig.slice(0, 2).map((s) => s.title)].filter(Boolean);
        return caseItem(c, st(parts.join(" · "), [c.ids.momentum, c.ids.trend, ...c.ids.signals.slice(0, 2)]));
      });
      draft.headline = rows.length ? `${rows.length} product${rows.length === 1 ? " is" : "s are"} ${up ? "gaining" : "losing"} momentum in your research` : `No product shows ${up ? "rising" : "falling"} momentum yet.`;
      if (!rows.length) draft.unavailable.push(st("Momentum needs at least two stored observations of a product (or a Google Trends import). History starts at your first analysis and is never back-filled.", []));
      draft.assumptions.push("Momentum comes from changes between Arbitra's own observations, signals and Google Trends — search interest is never sales.");
      finishList(draft, data, pool, cases, rows.map((r) => r.c));
      draft.followUps = [up ? "What products are losing momentum?" : "What products are gaining momentum?", "What changed since my last analysis?"];
      break;
    }
    case "SEASONAL":
      seasonalAnswer(plan, data, pool, draft, cases);
      break;
    case "DEMAND_VS_COMPETITION": {
      const hits = cases.filter((c) => c.cross.some((f) => f.key === "demand_competition" && f.stance === "supports")).sort(byStrength);
      const unknown = cases.filter((c) => c.cross.some((f) => f.key === "demand_competition" && f.stance === "unknown"));
      draft.items = hits.map((c) => caseItem(c, toStatement(c.cross.find((f) => f.key === "demand_competition")!)));
      draft.headline = hits.length ? `${hits.length} product${hits.length === 1 ? " has" : "s have"} evidenced demand with relatively weak competition` : "No product shows evidenced strong demand with weak competition.";
      if (unknown.length) draft.missing.push(st(`${unknown.length} product${unknown.length === 1 ? "" : "s"} can't be assessed — demand isn't evidenced by sold data (it is never inferred from asking prices, reviews or search interest).`, unknown.slice(0, 5).map((c) => c.ids.salesAvailability), "warning"));
      finishList(draft, data, pool, cases, hits);
      draft.followUps = ["Which products deserve more research?", "Compare these products."];
      break;
    }
    case "MARGIN_VS_RISK": {
      const hits = cases.filter((c) => c.cross.some((f) => f.key === "risk_profit" && f.title === "Good margin, unacceptable risk")).sort((a, b) => (b.d.profit.marginPct ?? 0) - (a.d.profit.marginPct ?? 0));
      draft.items = hits.map((c) => caseItem(c, toStatement(c.cross.find((f) => f.key === "risk_profit")!)));
      draft.headline = hits.length ? `${hits.length} product${hits.length === 1 ? " has" : "s have"} a good margin but unacceptable risk` : "No product combines a good margin with unacceptable risk.";
      const unknownMargin = cases.filter((c) => c.d.profit.marginPct === null).length;
      if (unknownMargin) draft.missing.push(st(`${unknownMargin} product${unknownMargin === 1 ? " has" : "s have"} no calculable margin (missing supplier or selling price).`, [], "warning"));
      draft.assumptions.push(`"Good margin" = at or above your minimum margin (${data.minMarginPct}%). "Unacceptable risk" = risk score ≥ 65 or a severity-3 product check.`);
      finishList(draft, data, pool, cases, hits);
      draft.followUps = ["Which products should I avoid?", "What are the biggest threats in my current product set?"];
      break;
    }
    case "SUPPLIER_CHANGES": {
      const types = new Set(["SUPPLIER_PRICE_DROP", "SUPPLIER_PRICE_INCREASE", "STOCK_OUT", "BACK_IN_STOCK"]);
      const sev = { critical: 3, warning: 2, positive: 1, info: 0 } as const;
      const rows = cases.flatMap((c) => c.d.signals.filter((s) => types.has(s.type)).map((s) => ({ c, s }))).sort((a, b) => sev[b.s.severity] - sev[a.s.severity] || Math.abs(b.s.changePct ?? 0) - Math.abs(a.s.changePct ?? 0)).slice(0, 10);
      draft.items = rows.map(({ c, s }) => {
        const marginChange = c.d.history.changes.find((x) => /margin/i.test(x.label));
        const matters = s.type === "STOCK_OUT" ? "you can't fulfil orders until it's back" : marginChange ? `margin ${pct(marginChange.before)} → ${pct(marginChange.after)}` : c.d.profit.marginPct !== null ? `current margin ${pct(c.d.profit.marginPct)}` : "margin not calculable";
        return caseItem(c, st(`${s.title} (${day(s.detectedAt)}) — ${matters}; verdict now ${c.verdict.label}.`, [`sig:${s.key}`, c.ids.margin, ...c.ids.changes.slice(0, 1)]));
      });
      draft.headline = rows.length ? `${rows.length} supplier change${rows.length === 1 ? "" : "s"} detected — ${rows.filter((r) => r.s.severity === "critical" || r.s.severity === "warning").length} need attention` : "No supplier price or stock changes detected.";
      if (!rows.length) draft.unavailable.push(st("Supplier changes are detected only by comparing two stored observations of the same product (e.g. two supplier captures). Capture supplier pages again over time.", []));
      finishList(draft, data, pool, cases, rows.map((r) => r.c));
      draft.followUps = ["Which products have good margins but unacceptable risk?", "What should I investigate today?"];
      break;
    }
    case "REVIEW_PAIN_POINTS":
      reviewAnswer(data, pool, draft, cases);
      break;
    case "NEEDS_RESEARCH": {
      // undecided products (WATCH / RESEARCH REQUIRED) with a gap, a contradiction or only search-level evidence
      const gapsOf = (c: ProductCase) => [...c.strength.gaps.map((g) => g.label), ...c.contradictions.map((x) => `resolve ${x.key.replace(/_/g, " ")}`)];
      const hits = cases.filter((c) => (c.verdict.code === "RESEARCH_MORE" || c.verdict.code === "WATCH") && (gapsOf(c).length || c.strength.strength !== "STRONG")).sort((a, b) => (b.d.opportunity.score ?? -1) - (a.d.opportunity.score ?? -1)).slice(0, 8);
      draft.items = hits.map((c) => {
        const gaps = gapsOf(c);
        return caseItem(c, st(gaps.length ? `Missing: ${gaps.join("; ")}` : (c.strength.reasons[0] ?? "Only search-level evidence so far."), [c.ids.salesAvailability, c.ids.opportunity], "warning"));
      });
      draft.headline = hits.length ? `${hits.length} product${hits.length === 1 ? " needs" : "s need"} more research before you decide` : "No product is waiting on missing evidence.";
      draft.assumptions.push("Ordered by opportunity score: products closest to a decision first.");
      finishList(draft, data, pool, cases, hits);
      draft.followUps = ["What evidence am I missing before making this decision?", "Find my strongest current opportunities."];
      break;
    }
    case "INVESTIGATE_TODAY":
      todayAnswer(data, pool, draft, cases);
      break;
    case "THREATS":
      threatsAnswer(data, pool, draft, cases);
      break;
    default:
      draft.headline = "Here's an overview of your products.";
      draft.items = [...cases].sort(byStrength).slice(0, 8).map((c) => caseItem(c));
      finishList(draft, data, pool, cases, cases.slice(0, 8));
  }
}

const toStatement = (f: { title: string; text: string; evidenceIds: string[]; stance: string }): Statement => ({ text: `${f.title}: ${f.text}`, evidenceIds: f.evidenceIds, tone: f.stance === "supports" ? "positive" : "warning" });

function calendarRef(pool: EvidencePool, w: { eventId: string; name: string; phase: string; researchStart: string; sellingStart: string; sellingEnd: string; lateEntryRisk: string }): string {
  return pool.add({ id: `cal:${w.eventId}:${w.sellingStart}`, kind: "calendar", provenance: "INFERRED", source: "UK seasonal calendar (Arbitra timing guidance — not demand)", field: w.name, value: w.phase, display: `${w.name}: ${w.phase}; research from ${w.researchStart}, selling ${w.sellingStart} → ${w.sellingEnd}; late-entry risk ${w.lateEntryRisk}`, timeless: true, href: "/seasonal" });
}

function seasonalHints(draft: Draft, data: AnalystData, cases: ProductCase[], pool: EvidencePool) {
  for (const w of (data.seasonal?.windows ?? []).filter((x) => x.phase === "research" || x.phase === "selling").slice(0, 3)) {
    const fit = cases.filter((c) => c.d.seasonal?.eventIds.includes(w.eventId));
    draft.opportunity.push(st(`${w.name} is in its ${w.phase} phase (selling ${day(w.sellingStart)} → ${day(w.sellingEnd)}); ${fit.length ? `${fit.length} of your products fit it` : "none of your analysed products fit it yet"}.`, [calendarRef(pool, w), ...fit.slice(0, 3).map((c) => c.ids.seasonal)]));
  }
}

function seasonalAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft, cases: ProductCase[]) {
  const asked = plan.seasonal?.eventIds ?? [];
  const windows = (data.seasonal?.windows ?? []).filter((w) => !asked.length || asked.includes(w.eventId)).filter((w) => w.phase !== "closed").slice(0, 6);
  draft.format = "simple";
  if (!windows.length) {
    draft.headline = asked.length ? `No upcoming window found for ${asked.join(", ")}.` : "No seasonal windows open in this period.";
    draft.unavailable.push(st("Seasonal guidance covers 17 UK events and seasons; ask about a different period (e.g. “next 90 days”).", []));
    return finishList(draft, data, pool, cases, []);
  }
  draft.tables.push({
    title: "Seasonal windows (timing, not demand)",
    columns: ["Phase", "Research from", "Selling window", "Late-entry risk"],
    rows: windows.map((w) => {
      const ref = calendarRef(pool, w);
      return { label: w.name, cells: [{ display: w.phase, evidenceId: ref, inferred: true }, { display: w.researchStart, evidenceId: ref }, { display: `${w.sellingStart} → ${w.sellingEnd}`, evidenceId: ref }, { display: w.lateEntryRisk, evidenceId: ref, inferred: true }] };
    }),
    note: "Calendar-based guidance with a 12-day sourcing/listing lead time. It says when to act, not how much will sell.",
  });
  const fitting = cases.filter((c) => windows.some((w) => c.d.seasonal?.eventIds.includes(w.eventId))).sort(byStrength);
  draft.items = fitting.slice(0, 10).map((c) => {
    const w = windows.find((x) => c.d.seasonal?.eventIds.includes(x.eventId))!;
    return caseItem(c, st(`Fits ${w.name} by its own title/category keywords; verdict ${c.verdict.label}.`, [c.ids.seasonal, c.ids.classification]));
  });
  const first = windows[0];
  draft.headline = asked.length
    ? `${first.name}: ${first.phase} phase — ${fitting.length ? `${fitting.length} of your products fit it` : "none of your analysed products fit it yet"}`
    : `${windows.length} seasonal window${windows.length === 1 ? "" : "s"} in this period; ${fitting.length} of your products fit one`;
  if (!fitting.length) draft.unavailable.push(st(`None of your analysed products' titles or categories match ${asked.length ? first.name : "these windows"}. Arbitra doesn't invent candidate products — research some for this event, analyse them, then ask again.`, [calendarRef(pool, first)]));
  for (const w of windows) {
    if (w.lateEntryRisk === "HIGH" || w.lateEntryRisk === "TOO_LATE") draft.risks.push(st(`${w.name}: late-entry risk ${w.lateEntryRisk} — stock bought now may arrive after demand peaks.`, [calendarRef(pool, w)], "warning"));
    else if (w.phase === "research" || w.phase === "upcoming") draft.next.push(st(`${w.name}: research now, list by ${day(w.sellingStart)}.`, [calendarRef(pool, w)]));
  }
  draft.assumptions.push("Seasonal fit = keyword relevance of your product's own title and category to the event. It is timing guidance, never a demand figure.");
  finishList(draft, data, pool, cases, fitting.slice(0, 10));
  draft.followUps = ["What opportunities exist next month?", "Which products deserve more research?"];
}

function reviewAnswer(data: AnalystData, pool: EvidencePool, draft: Draft, cases: ProductCase[]) {
  const withReviews = cases.filter((c) => c.d.evidence?.reviews);
  if (!withReviews.length) {
    draft.headline = "No reviews have been captured for your products yet.";
    draft.unavailable.push(st("Review pain points come from reviews you capture with the Browser Companion (tick “include review excerpts” on a product page). Reviews pasted into Listing Studio → Reviews are analysed in your browser and not stored.", []));
    return finishList(draft, data, pool, cases, []);
  }
  const themes = new Map<string, { count: number; products: ProductCase[]; inferred: boolean }>();
  for (const c of withReviews) {
    const r = c.d.evidence!.reviews!;
    for (const t of [...r.recurringProblems, ...r.complaints]) {
      const k = t.trim();
      if (!k) continue;
      const e = themes.get(k) ?? { count: 0, products: [], inferred: false };
      if (!e.products.includes(c)) {
        e.count++;
        e.products.push(c);
      }
      e.inferred = e.inferred || r.themesOrigin === "inferred";
      themes.set(k, e);
    }
  }
  const sorted = [...themes.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 10);
  if (sorted.length) {
    draft.tables.push({
      title: "Recurring customer pain points",
      columns: ["Products", "Origin"],
      rows: sorted.map(([t, e]) => ({ label: t, cells: [{ display: e.products.map((p) => p.d.title).slice(0, 3).join("; "), evidenceId: e.products[0].ids.reviewProblems ?? e.products[0].ids.reviewComplaints, inferred: e.inferred }, { display: e.inferred ? "INFERRED from your captured excerpts" : "As captured", evidenceId: null, inferred: e.inferred }] })),
      note: "Themes are only as complete as the excerpts you captured — a sample, not every review.",
    });
  }
  draft.items = withReviews.map((c) => {
    const r = c.d.evidence!.reviews!;
    return caseItem(c, st(`${r.averageRating !== null ? `${r.averageRating.toFixed(1)}★` : "rating not captured"}${r.reviewCount !== null ? ` (${num(r.reviewCount)} reviews)` : ""}${r.recurringProblems.length ? ` — recurring: ${r.recurringProblems.slice(0, 2).join("; ")}` : ""}`, [c.ids.reviewRating, c.ids.reviewCount, c.ids.reviewProblems]));
  });
  draft.headline = sorted.length ? `“${sorted[0][0]}” is the most common pain point across ${withReviews.length} product${withReviews.length === 1 ? "" : "s"} with captured reviews` : `${withReviews.length} product${withReviews.length === 1 ? " has" : "s have"} captured reviews, with no recurring complaints`;
  for (const [t, e] of sorted.slice(0, 3)) draft.next.push(st(`Answer “${t}” up front in your listing (description, photos) for ${e.products[0].d.title}.`, [e.products[0].ids.reviewProblems ?? e.products[0].ids.reviewComplaints]));
  draft.assumptions.push("A review count is never used as a sales figure.");
  finishList(draft, data, pool, cases, withReviews);
  draft.followUps = ["What psychological improvements would make this listing stronger?", "What image concepts would improve trust and click-through?"];
}

function todayAnswer(data: AnalystData, pool: EvidencePool, draft: Draft, cases: ProductCase[]) {
  const tasks: Array<{ c: ProductCase; urgency: number; s: Statement }> = [];
  const weekAgo = data.now.getTime() - 7 * 86_400_000;
  for (const c of cases) {
    for (const s of c.d.signals) {
      if ((s.severity === "critical" || s.severity === "warning") && Date.parse(s.detectedAt) >= weekAgo) tasks.push({ c, urgency: s.severity === "critical" ? 3 : 2, s: st(`${s.title} (${day(s.detectedAt)})`, [`sig:${s.key}`], "warning") });
    }
    if (c.d.watched && (c.verdict.code === "AVOID" || c.verdict.code === "STRONG_AVOID")) tasks.push({ c, urgency: 3, s: st(`On your watchlist but now ${c.verdict.label}.`, [c.ids.watched, c.ids.classification], "negative") });
    if (c.d.evidence?.supplier?.stockStatus === "out_of_stock" && (c.d.watched || isUp(c.verdict.code))) tasks.push({ c, urgency: 3, s: st(`Supplier out of stock (${c.d.evidence.supplier.supplier}).`, [c.ids.supplierStock], "negative") });
    if (c.contradictions.length && isUp(c.verdict.code)) tasks.push({ c, urgency: 2, s: st(`Contradictory evidence: ${c.contradictions[0].resolution}`, [...c.contradictions[0].a.evidenceIds, ...c.contradictions[0].b.evidenceIds], "warning") });
    const b = c.d.seasonal?.best;
    if (b && !c.d.seasonal!.evergreen && b.phase === "research" && b.lateEntryRisk === "LOW") tasks.push({ c, urgency: 2, s: st(`${b.name} research window is open — prepare before ${b.sellingStart}.`, [c.ids.seasonal]) });
    const age = c.d.analysedAt ? (data.now.getTime() - Date.parse(c.d.analysedAt)) / 86_400_000 : null;
    if (age !== null && age > 14 && isUp(c.verdict.code)) tasks.push({ c, urgency: 1, s: st(`Data is ${Math.round(age)} days old — refresh before deciding.`, [c.ids.opportunity]) });
  }
  tasks.sort((a, b) => b.urgency - a.urgency);
  const top = tasks.slice(0, 8);
  draft.items = top.map((t) => caseItem(t.c, t.s));
  draft.headline = top.length ? `${top.length} thing${top.length === 1 ? "" : "s"} to look at today — start with “${top[0].c.d.title}”` : "Nothing urgent today.";
  if (!top.length) draft.why.push(st("No recent warning signals, stock-outs, contradictions, opening seasonal windows or stale SELL/WATCH products.", []));
  finishList(draft, data, pool, cases, [...new Set(top.map((t) => t.c))]);
  draft.followUps = ["What are the biggest threats in my current product set?", "What changed since my last analysis?"];
}

function threatsAnswer(data: AnalystData, pool: EvidencePool, draft: Draft, cases: ProductCase[]) {
  const items: Array<{ item: AnswerItem; weight: number; c: ProductCase | null }> = [];
  for (const c of cases) {
    const reasons: Statement[] = [];
    let w = 0;
    for (const s of c.d.signals.filter((x) => x.severity === "critical" || x.severity === "warning")) {
      reasons.push(st(s.title, [`sig:${s.key}`]));
      w += s.severity === "critical" ? 3 : 2;
    }
    const dom = c.cross.find((f) => f.key === "competition_sellers");
    if (dom) {
      reasons.push(st(dom.text, dom.evidenceIds));
      w += 2;
    }
    const severe = c.d.productRisks.filter((r) => r.severity === 3);
    severe.forEach((r) => {
      reasons.push(st(`${r.label}: ${r.detail}`, [c.ids.risks[c.d.productRisks.indexOf(r)]]));
      w += 3;
    });
    if (c.d.seasonal?.closingSoon && c.d.seasonal.best) {
      reasons.push(st(`${c.d.seasonal.best.name} window closing`, [c.ids.seasonal]));
      w += 1;
    }
    if (c.d.watched && (c.verdict.code === "AVOID" || c.verdict.code === "STRONG_AVOID")) {
      reasons.push(st(`Watched but ${c.verdict.label}`, [c.ids.watched]));
      w += 3;
    }
    if (reasons.length) items.push({ item: caseItem(c, { text: reasons.map((r) => r.text).slice(0, 3).join(" · "), evidenceIds: reasons.flatMap((r) => r.evidenceIds), tone: "warning" }), weight: w, c });
  }
  for (const t of data.sellerTrends.slice(0, 5)) {
    const id = pool.add({ id: `seller-trend:${t.sellerKey}`, kind: "seller", provenance: "INFERRED", source: "Your seller research observations over time", subject: t.username, sellerKey: t.sellerKey, field: "Seller becoming stronger", value: t.signals.join("; "), observedAt: t.since, href: `/sellers/${t.sellerKey}` });
    items.push({ item: { productId: null, sellerKey: t.sellerKey, title: t.username, href: `/sellers/${t.sellerKey}`, verdict: null, badges: ["SELLER"], metrics: [], reason: st(`Getting stronger: ${t.signals.join("; ")}`, [id], "warning") }, weight: 2, c: null });
  }
  items.sort((a, b) => b.weight - a.weight);
  draft.items = items.slice(0, 10).map((x) => x.item);
  draft.headline = items.length ? `${items.length} threat${items.length === 1 ? "" : "s"} in your product set — biggest: “${items[0].item.title}”` : "No specific threats in your stored evidence.";
  if (!items.length) draft.why.push(st("No warning signals, dominant sellers, severe product checks, closing windows or watched AVOID products.", []));
  finishList(draft, data, pool, cases, items.map((x) => x.c).filter((c): c is ProductCase => Boolean(c)));
  draft.followUps = ["Which products should I avoid?", "What should I investigate today?"];
}
