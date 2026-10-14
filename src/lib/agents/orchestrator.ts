import { buildCase, nextActions, st, type ProductCase } from "@/lib/analyst/case";
import { VERDICT_RANK } from "@/lib/analyst/compose-product";
import { DEMO_CONFIDENCE_CAP } from "@/lib/analyst/confidence";
import type { AnalystData } from "@/lib/analyst/data";
import { answerFactRequests } from "@/lib/analyst/guards";
import type { AnalystPlan } from "@/lib/analyst/planner";
import { acceptGroundedText, DETERMINISTIC_PROVIDER, type AnalystLanguageProvider } from "@/lib/analyst/provider";
import { EvidencePool, day, isInferredOnly, money, num } from "@/lib/analyst/provenance";
import type { AnalystConfidence, AnalystVerdict, ConfidenceFactor, Statement } from "@/lib/analyst/types";
import { INTENT_LABELS, reasonSubstance, VERDICT_LABELS } from "@/lib/analyst/types";
import { confidenceLevelForScore } from "@/lib/intelligence/core";
import { auditFix, issuesFor, penaltyFor } from "./auditor";
import { AgentContext, deepFreeze } from "./context";
import { checkRecommendation } from "./permissions";
import { AGENT_REGISTRY, type AgentRegistry } from "./registry";
import { confirmCandidates, planRoute, taskSummary, type RouteCandidate, type RoutePlan } from "./routing";
import { runJobs, type AgentRun, type RunnerOptions } from "./runner";
import type { AgentResult, AgentRole, AgentTask, AuditReport, CoreVerdict, Disagreement, DisagreementPosition, MultiAgentRunResult, PolicyStep, SelectedAgent, SkippedAgent } from "./types";
import { AGENT_LABELS } from "./types";

/**
 * ARBITRA CORE — the orchestrator (pure apart from awaiting the agents).
 *
 *  1. understand the objective (Phase 6 planner) and route: pick only the agents it needs;
 *  2. delegate structured tasks — independent agents run concurrently, a portfolio lead
 *     shortlists first and the others vet the shortlist;
 *  3. have the EVIDENCE AUDITOR check every claim before any verdict;
 *  4. resolve disagreements by evidence quality — never by averaging scores — and give ONE
 *     grounded verdict that never exceeds the Phase 6 evidence-based baseline.
 *
 * Example: PRODUCT HUNTER SELL + PROFIT STRONG + RISK HOLD (supplier instability) + AUDITOR
 * "demand evidence incomplete" → RESEARCH MORE (the auditor's block is decisive).
 */

export const CORE_RULES = {
  /** A cautious agent prevails when its evidence weight is at least this share of the positive agents' average weight. */
  cautionPrevails: 0.8,
  negativePrevails: 0.6,
  failedAgentPenalty: 10,
  missingAuditPenalty: 15,
} as const;

const rank = (v: AnalystVerdict) => VERDICT_RANK[v];
const trim = (s: string, n = 150) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const LIST_INTENTS = new Set(["AVOID_LIST", "THREATS", "REVIEW_PAIN_POINTS", "SUPPLIER_CHANGES"]);

export interface OrchestrateInput {
  objective: string;
  plan: AnalystPlan;
  data: AnalystData;
  registry?: AgentRegistry;
  options?: RunnerOptions;
  provider?: AnalystLanguageProvider;
  providerTimeoutMs?: number;
}

export async function orchestrate(input: OrchestrateInput): Promise<MultiAgentRunResult> {
  const clock = input.options?.clock ?? Date.now;
  const t0 = clock();
  const registry = input.registry ?? AGENT_REGISTRY;
  const plan = input.plan;
  const data = deepFreeze(input.data);
  const env = { plan, data };
  const route = planRoute(plan, input.objective, registry);
  const selected: SelectedAgent[] = [];
  const skipped: SkippedAgent[] = [...route.skipped];
  const runs: AgentRun[] = [];
  const notes: string[] = [];

  const makeTask = (c: RouteCandidate, productIds: string[]): AgentTask => ({
    objective: input.objective,
    intent: plan.intent,
    mode: c.mode,
    productIds: c.mode === "shortlist" ? [] : productIds,
    sellerKeys: route.sellerKeys,
    wave: c.wave,
    summary: taskSummary(c.role, c.mode, plan.intent, productIds.length, route.sellerKeys.length),
  });
  const emit = (e: Parameters<NonNullable<RunnerOptions["onEvent"]>>[0]) => {
    try {
      input.options?.onEvent?.(e);
    } catch {
      /* listeners never break a run */
    }
  };
  const launch = async (cands: RouteCandidate[], productIds: string[]) => {
    const { selected: chosen, skipped: notChosen } = confirmCandidates(cands, data, productIds, plan);
    skipped.push(...notChosen);
    if (chosen.length || notChosen.length) emit({ type: "wave", at: clock(), wave: cands[0]?.wave ?? 1, roles: chosen.map((c) => c.role), skipped: notChosen });
    const jobs = chosen.map((c) => {
      const def = registry.get(c.role)!;
      const task = makeTask(c, productIds);
      selected.push({ role: c.role, task: task.summary, reason: c.reason, wave: c.wave, required: c.required });
      return { def, task, ctx: new AgentContext(def.policy, task, env) };
    });
    const out = await runJobs(jobs, input.options);
    runs.push(...out);
    return out;
  };

  let focus = route.productIds;
  let audit: AuditReport | null = null;
  const auditorCandidate = route.candidates.find((c) => c.role === "EVIDENCE_AUDITOR");

  if (route.kind !== "clarify" && route.kind !== "help") {
    const wave1 = await launch(route.candidates.filter((c) => c.wave === 1), route.productIds);
    const wave2 = route.candidates.filter((c) => c.wave === 2);
    if (route.lead) {
      const lead = wave1.find((r) => r.result.role === route.lead);
      focus = lead?.result.status === "completed" ? lead.result.shortlist : [];
      if (!focus.length) {
        const why = (c: RouteCandidate) => ({ role: c.role, reason: lead?.result.status === "failed" ? `${AGENT_LABELS[route.lead!]} failed, so there was no shortlist to vet.` : `${AGENT_LABELS[route.lead!]} shortlisted no products — nothing to vet.` });
        for (const c of wave2) skipped.push(why(c));
        if (wave2.length) emit({ type: "wave", at: clock(), wave: 2, roles: [], skipped: wave2.map(why) });
      } else await launch(wave2, focus);
    } else if (wave2.length) await launch(wave2, focus);

    if (auditorCandidate) {
      if (runs.length) {
        const merged = new EvidencePool(data.now);
        for (const r of runs) merged.merge(r.ctx.pool.all());
        const def = registry.get("EVIDENCE_AUDITOR")!;
        const task = makeTask(auditorCandidate, focus);
        selected.push({ role: "EVIDENCE_AUDITOR", task: task.summary, reason: auditorCandidate.reason, wave: 3, required: true });
        emit({ type: "wave", at: clock(), wave: 3, roles: ["EVIDENCE_AUDITOR"], skipped: [] });
        const [ar] = await runJobs([{ def, task, ctx: new AgentContext(def.policy, task, env, { pool: merged, peers: runs.map((r) => r.result) }) }], input.options);
        runs.push(ar);
        audit = ar.result.status === "completed" ? ar.audit : null;
      } else skipped.push({ role: "EVIDENCE_AUDITOR", reason: "No specialist ran, so there were no claims to check." });
    }
  }

  // ---- evidence from every agent, plus ARBITRA CORE's own case files ----
  const pool = new EvidencePool(data.now);
  for (const r of runs) pool.merge(r.ctx.pool.all());
  const results = runs.map((r) => cleanResult(r.result, pool));
  const core = synthesise({ route, plan, data, results, audit, auditorExpected: Boolean(auditorCandidate) && runs.length > 0, focus, registry, pool, objective: input.objective });
  emit({ type: "core", at: clock(), verdict: core.verdict, label: core.label, headline: core.headline });

  // ---- what the run cites ----
  const cited = new Set<string>();
  for (const r of results) {
    r.evidenceIds.forEach((id) => cited.add(id));
  }
  for (const s of [...core.reasons, ...core.nextActions, ...core.unavailable]) s.evidenceIds.forEach((id) => cited.add(id));
  for (const i of audit?.issues ?? []) i.evidenceIds.forEach((id) => cited.add(id));
  const evidence = pool.all().filter((e) => cited.has(e.id));

  const failed = results.filter((r) => r.status === "failed");
  if (failed.length) notes.push(`${failed.map((r) => r.label).join(", ")} failed — ${failed.length === 1 ? "its" : "their"} view is missing and ARBITRA CORE stayed cautious.`);
  if (data.dossiers.some((d) => focus.includes(d.productId) && d.isDemo)) notes.push("Some products use DEMO data — never real market evidence; verdicts on demo data are capped at WATCH.");
  const finished = clock();
  let result: MultiAgentRunResult = {
    version: 1,
    objective: input.objective,
    intent: plan.intent,
    plan: { intent: plan.intent, mode: plan.mode, productIds: plan.productIds, sellerKeys: plan.sellerKeys, references: plan.references, factRequests: plan.factRequests, ambiguities: plan.ambiguities, needs: plan.needs },
    selected,
    skipped: dedupeSkipped(skipped, selected),
    results,
    audit,
    core,
    evidence,
    status: results.length && failed.length === results.length ? "failed" : failed.length ? "partial" : "completed",
    startedAt: new Date(t0).toISOString(),
    finishedAt: new Date(finished).toISOString(),
    durationMs: Math.max(0, finished - t0),
    provider: { id: DETERMINISTIC_PROVIDER.id, narrative: null },
    notes: [...new Set([...notes, ...plan.ambiguities])],
  };
  if (input.provider) result = await withCoreNarrative(result, input.provider, input.providerTimeoutMs);
  return result;
}

function dedupeSkipped(skipped: SkippedAgent[], selected: SelectedAgent[]): SkippedAgent[] {
  const ran = new Set(selected.map((s) => s.role));
  const out: SkippedAgent[] = [];
  for (const s of skipped) if (!ran.has(s.role) && !out.some((x) => x.role === s.role)) out.push(s);
  return out;
}

/** Drop citations of evidence that doesn't exist (the auditor already flagged them) and mark inferred-only statements. */
function cleanResult(r: AgentResult, pool: EvidencePool): AgentResult {
  const clean = (s: Statement): Statement => {
    const ids = [...new Set(s.evidenceIds.filter((id) => pool.has(id)))];
    return { ...s, evidenceIds: ids, inferred: isInferredOnly(ids, pool) || undefined };
  };
  return {
    ...r,
    findings: r.findings.map(clean),
    risks: r.risks.map(clean),
    missing: r.missing.map(clean),
    nextAction: r.nextAction ? clean(r.nextAction) : null,
    subjects: r.subjects.map((s) => ({ ...s, evidenceIds: s.evidenceIds.filter((id) => pool.has(id)) })),
    evidenceIds: r.evidenceIds.filter((id) => pool.has(id)),
  };
}

// ===========================================================================
// Synthesis
// ===========================================================================

interface SynthInput {
  route: RoutePlan;
  plan: AnalystPlan;
  data: AnalystData;
  results: AgentResult[];
  audit: AuditReport | null;
  auditorExpected: boolean;
  focus: string[];
  registry: AgentRegistry;
  pool: EvidencePool;
  objective: string;
}

export interface ResolvedSubject {
  c: ProductCase;
  verdict: AnalystVerdict;
  policy: PolicyStep[];
  decisive: PolicyStep | null;
  /** Short phrase for the headline. */
  decisiveShort: string | null;
  disagreement: Disagreement | null;
  positions: DisagreementPosition[];
  confidence: AnalystConfidence;
  reasons: Statement[];
  nextActions: Statement[];
}

/** Resolve one product: baseline → hard stops → auditor → failures → holds → disagreements by evidence weight. */
export function resolveSubject(c: ProductCase, results: AgentResult[], audit: AuditReport | null, opts: { auditorExpected: boolean; registry: AgentRegistry }): ResolvedSubject {
  const R = CORE_RULES;
  const pid = c.d.productId;
  const baseline = c.verdict.code;
  let v = baseline;
  let decisive: PolicyStep | null = null;
  let decisiveShort: string | null = null;
  const policy: PolicyStep[] = [{ rule: "Baseline", effect: "keep", detail: `Phase 6 analyst verdict ${VERDICT_LABELS[baseline]} — ${trim((c.verdict.reasons[0] ? reasonSubstance(c.verdict.reasons[0].text) : null) ?? c.d.opportunity.summary)}`, cap: null }];
  const cap = (to: AnalystVerdict, rule: string, detail: string, effect: PolicyStep["effect"] = "cap", short?: string) => {
    if (rank(v) > rank(to)) {
      v = to;
      decisive = { rule, effect, detail, cap: to };
      decisiveShort = short ?? detail;
      policy.push(decisive);
    } else policy.push({ rule, effect: "note", detail: `${detail} (already at or below ${VERDICT_LABELS[to]})`, cap: to });
  };

  const specialists = results.filter((r) => r.role !== "EVIDENCE_AUDITOR" && r.role !== "ARBITRA_CORE");
  const positions: DisagreementPosition[] = [];
  const sub = (role: AgentRole) => specialists.find((r) => r.role === role && r.status === "completed")?.subjects.find((s) => s.kind === "product" && s.id === pid);
  for (const r of specialists) {
    if (r.status !== "completed") continue;
    const s = r.subjects.find((x) => x.kind === "product" && x.id === pid);
    if (!s || s.stance === "info") continue;
    positions.push({ role: r.role, verdict: s.verdict, stance: s.stance, confidence: s.confidence, weight: Math.round((s.confidence / 100) * (1 - (s.inferredShare ?? 1)) * 100) / 100 });
  }

  // 1. hard stop from the Risk Analyst
  const risk = sub("RISK_ANALYST");
  if (risk?.blocking) cap(baseline === "STRONG_AVOID" ? "STRONG_AVOID" : "AVOID", "Risk block", `RISK ANALYST: ${risk.note}`, "block", `blocked by the Risk Analyst — ${trim(risk.note, 110)}`);
  // 2. failed critical agents
  for (const r of specialists.filter((x) => x.status === "failed" && opts.registry.get(x.role)?.critical)) cap("RESEARCH_MORE", "Critical agent failed", `${r.label} failed (${r.error ?? "error"}) — no positive verdict without it.`, "cap", `${r.label} failed, so ARBITRA CORE won't give a positive verdict`);
  // 3. Evidence Auditor
  const issues = issuesFor(audit, pid);
  if (opts.auditorExpected && !audit) cap("RESEARCH_MORE", "Audit missing", "The Evidence Auditor didn't complete — no positive verdict without an audit.", "cap", "the Evidence Auditor didn't complete, so no positive verdict");
  const blocks = issues.filter((i) => i.severity === "block");
  const blockCodes = [...new Set(blocks.map((i) => i.code.replace(/_/g, " ").toLowerCase()))].join(", ");
  if (blocks.length) cap("RESEARCH_MORE", "Evidence Auditor block", `EVIDENCE AUDITOR: ${blockCodes} — ${trim(blocks[0].text, 160)}`, "block", `held back by the Evidence Auditor (${blockCodes})`);
  // 4. supplier / stability hold
  if (risk?.stance === "hold") cap("WATCH", "Risk hold", `RISK ANALYST HOLD: ${risk.note}`, "cap", `on hold — ${trim(risk.note, 110)}`);
  // 5. a sourcing verdict needs a margin
  const profit = sub("PROFIT_ANALYST");
  if (profit && profit.stance === "insufficient") cap("RESEARCH_MORE", "Profit unknown", `PROFIT ANALYST: ${profit.note}`, "cap", `the margin is unknown — ${trim(profit.note, 100)}`);
  // 6. disagreements, weighed by evidence quality (confidence × share of non-inferred evidence)
  const pos = positions.filter((p) => p.stance === "positive");
  const dissent = positions.filter((p) => p.stance === "caution" || p.stance === "negative" || p.stance === "hold");
  let disagreement: Disagreement | null = null;
  if (dissent.length && (pos.length || rank(baseline) >= rank("SELL"))) {
    const avgPos = pos.length ? pos.reduce((s, p) => s + p.weight, 0) / pos.length : 0;
    const lines: string[] = [];
    let cautiousWon = dissent.some((d) => d.stance === "hold");
    for (const d of dissent.filter((x) => x.stance !== "hold")) {
      const prevails = d.weight >= (d.stance === "negative" ? R.negativePrevails : R.cautionPrevails) * avgPos;
      const label = AGENT_LABELS[d.role];
      if (d.stance === "negative") {
        if (prevails) cap("WATCH", "Negative specialist prevails", `${label} ${d.verdict} (evidence weight ${d.weight.toFixed(2)} vs positive average ${avgPos.toFixed(2)})`, "cap", `${label} ${d.verdict} carries the stronger evidence`);
        else cap("SELL", "Negative specialist outweighed", `${label} ${d.verdict} is outweighed (weight ${d.weight.toFixed(2)} vs ${avgPos.toFixed(2)}) but still rules out a strong-evidence SELL`);
      } else if (prevails) cap("SELL", "Cautious specialist prevails", `${label} ${d.verdict} (weight ${d.weight.toFixed(2)} vs ${avgPos.toFixed(2)}) rules out a strong-evidence SELL`);
      cautiousWon ||= prevails;
      lines.push(`${label} ${d.verdict ?? d.stance} ${prevails ? "prevails" : "is outweighed"} (weight ${d.weight.toFixed(2)} vs positive average ${avgPos.toFixed(2)})`);
    }
    for (const d of dissent.filter((x) => x.stance === "hold")) lines.push(`${AGENT_LABELS[d.role]} HOLD always prevails over positive calls until supplier stability is re-checked`);
    disagreement = {
      subjectId: pid,
      subjectTitle: c.d.title,
      positions: [...pos, ...dissent],
      outcome: "positive_side_prevails",
      resolution: `${pos.length ? `${pos.map((p) => `${AGENT_LABELS[p.role]} ${p.verdict}`).join(", ")} vs ` : ""}${dissent.map((d) => `${AGENT_LABELS[d.role]} ${d.verdict}`).join(", ")}. ${lines.join("; ")}. Weights are confidence × share of non-inferred evidence — scores are never averaged.`,
    };
    disagreement.outcome = cautiousWon ? "cautious_side_prevails" : "positive_side_prevails";
  }
  if (blocks.length === 0 && issues.length) cap("SELL", "Evidence Auditor caution", `EVIDENCE AUDITOR: ${issues.length} caution${issues.length === 1 ? "" : "s"} (${[...new Set(issues.map((i) => i.code.replace(/_/g, " ").toLowerCase()))].slice(0, 3).join(", ")}) — no strong-evidence SELL`);
  if (pos.length && rank(baseline) <= rank("RESEARCH_MORE")) policy.push({ rule: "Never above baseline", effect: "note", detail: `${pos.map((p) => AGENT_LABELS[p.role]).join(", ")} ${pos.length === 1 ? "is" : "are"} positive, but ARBITRA CORE never raises a verdict above the evidence-based baseline (${VERDICT_LABELS[baseline]}).`, cap: baseline });
  if (disagreement) disagreement.outcome = rank(v) <= rank("AVOID") ? "negative_side_prevails" : v === "RESEARCH_MORE" ? "research_more" : disagreement.outcome;

  // confidence: Phase 6 analyst confidence − audit / failure penalties (demo stays capped)
  const factors: ConfidenceFactor[] = [...c.confidence.factors];
  let score = c.confidence.score;
  const auditPenalty = audit ? penaltyFor(issues) : opts.auditorExpected ? R.missingAuditPenalty : 0;
  if (auditPenalty) {
    score -= auditPenalty;
    factors.push({ key: "audit", label: "Evidence Auditor", effect: -auditPenalty, detail: audit ? `${issues.length} issue${issues.length === 1 ? "" : "s"} for this product` : "audit missing" });
  }
  const failedCritical = specialists.filter((x) => x.status === "failed" && opts.registry.get(x.role)?.critical).length;
  if (failedCritical) {
    score -= failedCritical * R.failedAgentPenalty;
    factors.push({ key: "failed-agents", label: "Failed agents", effect: -failedCritical * R.failedAgentPenalty, detail: `${failedCritical} critical agent${failedCritical === 1 ? "" : "s"} failed` });
  }
  score = Math.max(0, Math.round(c.d.isDemo ? Math.min(score, DEMO_CONFIDENCE_CAP) : score));
  const level = confidenceLevelForScore(score);
  const confidence: AnalystConfidence = { score, level, factors, summary: `${level.replace(/_/g, " ")} (${score}/100) — analyst confidence ${c.confidence.score}${auditPenalty ? `, auditor −${auditPenalty}` : ""}${failedCritical ? `, failed agents −${failedCritical * R.failedAgentPenalty}` : ""}.` };

  // reasons (each cites evidence)
  const toneOf = (s: DisagreementPosition["stance"]): Statement["tone"] => (s === "positive" ? "positive" : s === "negative" ? "negative" : s === "insufficient" ? "neutral" : "warning");
  const reasons: Statement[] = [st(`Baseline: ${VERDICT_LABELS[baseline]} — ${trim(c.verdict.reasons[0]?.text ?? c.d.opportunity.summary)}`, c.verdict.reasons[0]?.evidenceIds ?? [c.ids.opportunity])];
  for (const p of positions) {
    const s = sub(p.role);
    reasons.push(st(`${AGENT_LABELS[p.role]}: ${p.verdict ?? p.stance} — ${trim(s?.note ?? "", 160)}`, (s?.evidenceIds ?? []).slice(0, 5), toneOf(p.stance)));
  }
  if (audit) reasons.push(st(`EVIDENCE AUDITOR: ${blocks.length ? "BLOCK" : issues.length ? "CAUTION" : "PASS"}${issues[0] ? ` — ${trim(issues[0].text, 160)}` : " — every claim is backed by the right kind of evidence"}`, issues.flatMap((i) => i.evidenceIds).slice(0, 5), blocks.length ? "negative" : issues.length ? "warning" : "positive"));
  const dec = decisive as PolicyStep | null;
  if (dec) reasons.push(st(`Decided by: ${dec.rule} — ${trim(dec.detail, 180)}`, [], "warning"));

  // next actions: fix the decisive problem first, then the Phase 6 next steps for the final verdict
  const next: Statement[] = [];
  if (blocks[0]) next.push(st(auditFix(blocks[0].code), blocks[0].evidenceIds, "warning"));
  for (const role of ["RISK_ANALYST", "PROFIT_ANALYST", "MARKET_ANALYST", "PRODUCT_HUNTER"] as const) {
    const r = specialists.find((x) => x.role === role && x.status === "completed");
    const s = sub(role);
    if (r?.nextAction && s && (s.stance === "hold" || s.stance === "negative" || s.stance === "insufficient")) next.push(r.nextAction);
  }
  next.push(...nextActions({ ...c, verdict: { ...c.verdict, code: v, label: VERDICT_LABELS[v] } }));
  const nextClean = next.filter((s, i) => s.text && next.findIndex((y) => y.text === s.text) === i && checkRecommendation(s.text).ok).slice(0, 4);
  return { c, verdict: v, policy, decisive: dec, decisiveShort, disagreement, positions, confidence, reasons, nextActions: nextClean };
}

function synthesise(i: SynthInput): CoreVerdict {
  const { route, plan, data, results, audit, pool } = i;
  const cases = i.focus.map((id) => data.dossiers.find((d) => d.productId === id)).filter((d): d is NonNullable<typeof d> => Boolean(d)).map((d) => buildCase(d, pool, data));
  const unavailable = factGuard(plan, data, cases, pool);
  const empty = (headline: string, extra: Partial<CoreVerdict> = {}): CoreVerdict => ({
    verdict: null,
    label: null,
    subject: null,
    headline,
    reasons: [],
    policy: [],
    confidence: { score: 0, level: "INSUFFICIENT_DATA", factors: [], summary: "No conclusion drawn." },
    disagreements: [],
    ranking: [],
    nextActions: [],
    unavailable,
    baseline: null,
    ...extra,
  });

  if (route.kind === "help") return empty("Give ARBITRA CORE an objective about your products, sellers, listings or store — it picks the specialists it needs.", { reasons: ["Should I sell the PETLIBRO fountain?", "Compare my two dog beds.", "What should I sell this month?", "Is the listing for my lamp persuasive?", "How is my store doing?"].map((q) => st(`Try: “${q}”`)) });
  if (route.kind === "clarify") {
    const sellers = plan.needs.seller || plan.needs.sellers2;
    const list = sellers ? data.catalogSellers.slice(0, 6).map((s) => s.username) : data.catalogProducts.slice(0, 6).map((p) => p.title);
    return empty(sellers ? (plan.needs.sellers2 ? "Which sellers should be compared? Name two or more from your research." : "Which seller do you mean? Name one from your research.") : plan.needs.products2 ? "Which products should be compared? Name two or more of your analysed products." : "Which product do you mean? Name it, or start the run from its product page.", { reasons: list.map((t) => st(`Option: ${t}`)), unavailable: [...unavailable, ...plan.references.filter((r) => !r.resolved).map((r) => st(`Couldn't resolve “${r.phrase}”: ${r.note}.`, [], "warning"))] });
  }

  const specialists = results.filter((r) => r.role !== "EVIDENCE_AUDITOR");
  if (route.kind === "product" || route.kind === "compare" || route.kind === "portfolio") {
    const resolved = cases.map((c) => resolveSubject(c, results, audit, { auditorExpected: i.auditorExpected, registry: i.registry }));
    const ranked = [...resolved].sort((a, b) => rank(b.verdict) - rank(a.verdict) || b.confidence.score - a.confidence.score || (b.c.d.opportunity.score ?? -1) - (a.c.d.opportunity.score ?? -1));
    const ranking = ranked.map((r) => ({ id: r.c.d.productId, title: r.c.d.title, verdict: r.verdict, confidence: r.confidence.score, baseline: r.c.verdict.code }));
    const disagreements = resolved.map((r) => r.disagreement).filter((d): d is Disagreement => Boolean(d));
    if (!resolved.length) {
      const lead = route.lead ? specialists.find((r) => r.role === route.lead) : null;
      return empty(lead ? `No product qualifies — ${lead.headline}` : "None of the products named are in your analysed products.", { reasons: lead ? lead.findings.slice(0, 4) : [], nextActions: lead?.nextAction ? [lead.nextAction] : [], unavailable: lead ? [...unavailable, ...lead.missing.slice(0, 4)] : unavailable });
    }
    const listOnly = route.kind === "portfolio" && LIST_INTENTS.has(plan.intent);
    const best = ranked[0];
    const primary = route.kind === "product" ? resolved[0] : best;
    const leadResult = route.lead ? specialists.find((r) => r.role === route.lead) : null;
    let headline: string;
    if (route.kind === "product") {
      const d = primary.decisive;
      const agree = primary.positions.length && primary.positions.every((p) => p.stance === primary.positions[0].stance);
      const dis = primary.disagreement;
      const dissenters = dis ? dis.positions.filter((p) => p.stance !== "positive").map((p) => `${AGENT_LABELS[p.role]} ${p.verdict}`) : [];
      // the reason that actually decided it: a policy cap, else what held the analyst's own verdict back, else agreement/disagreement
      const held = primary.verdict === primary.c.verdict.code && rank(primary.verdict) < rank("SELL") ? primary.c.verdict.blockers[0]?.text : undefined;
      const few = dissenters.slice(0, 2);
      headline = `“${primary.c.d.title}”: ${VERDICT_LABELS[primary.verdict]} — ${d ? trim(primary.decisiveShort ?? d.detail, 170) : held ? trim(held, 170) : agree ? `the specialists agree (${primary.positions.map((p) => p.verdict).join(", ")})` : dis ? `the specialists disagree; ${few.join(" and ")} ${dis.outcome === "cautious_side_prevails" ? `${few.length === 1 ? "carries" : "carry"} enough evidence weight to keep it cautious` : `${few.length === 1 ? "is" : "are"} outweighed by stronger evidence`}` : trim((primary.c.verdict.reasons[0] ? reasonSubstance(primary.c.verdict.reasons[0].text) : null) ?? "on the stored evidence", 150)}`;
      if (plan.intent === "UNAVAILABLE_FACT" && unavailable.length) headline = `Part of that isn't something Arbitra can know (see UNAVAILABLE) — on the evidence it has: ${headline}`;
    } else if (route.kind === "compare") {
      headline = rank(best.verdict) >= rank("WATCH") ? `“${best.c.d.title}” is the strongest after review (${VERDICT_LABELS[best.verdict]}, confidence ${best.confidence.score}/100)` : `None is ready — “${best.c.d.title}” is closest (${VERDICT_LABELS[best.verdict]})`;
    } else if (listOnly) {
      headline = `${leadResult?.label ?? "ARBITRA CORE"} flagged ${ranked.length} product${ranked.length === 1 ? "" : "s"} for “${INTENT_LABELS[plan.intent]}”; after review: ${ranked.map((r) => `${r.c.d.title} (${VERDICT_LABELS[r.verdict]})`).slice(0, 3).join(", ")}`;
    } else {
      headline = rank(best.verdict) >= rank("WATCH") ? `Of ${ranked.length} shortlisted, “${best.c.d.title}” is strongest after review (${VERDICT_LABELS[best.verdict]}, confidence ${best.confidence.score}/100)` : `${ranked.length} shortlisted, none ready yet — closest: “${best.c.d.title}” (${VERDICT_LABELS[best.verdict]})`;
    }
    const reasons = route.kind === "product" ? primary.reasons : [...ranked.map((r) => st(`${r.c.d.title}: ${VERDICT_LABELS[r.verdict]}${r.verdict !== r.c.verdict.code ? ` (baseline ${VERDICT_LABELS[r.c.verdict.code]})` : ""} — ${r.decisive ? trim(r.decisiveShort ?? r.decisive.detail, 140) : trim(r.c.verdict.reasons[0]?.text ?? "", 140)}`, r.c.verdict.reasons[0]?.evidenceIds ?? [r.c.ids.opportunity], rank(r.verdict) >= rank("SELL") ? "positive" : rank(r.verdict) <= rank("AVOID") ? "negative" : "neutral")), ...(audit ? [st(`EVIDENCE AUDITOR: ${audit.status} — ${audit.issues.length} issue${audit.issues.length === 1 ? "" : "s"} across ${audit.checkedClaims} claims`, audit.issues.flatMap((x) => x.evidenceIds).slice(0, 5), audit.status === "PASS" ? "positive" : "warning")] : [])];
    return {
      verdict: listOnly ? null : primary.verdict,
      label: listOnly ? null : VERDICT_LABELS[primary.verdict],
      subject: listOnly ? null : { kind: "product", id: primary.c.d.productId, title: primary.c.d.title },
      headline,
      reasons,
      policy: route.kind === "product" ? primary.policy : listOnly ? [] : primary.policy,
      confidence: primary.confidence,
      disagreements,
      ranking,
      nextActions: primary.nextActions,
      unavailable,
      baseline: listOnly ? null : primary.c.verdict.code,
    };
  }

  // ---- single-domain and non-product objectives: the lead specialist's conclusion, audited ----
  const lead = specialists.find((r) => r.status === "completed") ?? specialists[0];
  if (!lead) {
    return empty(unavailable.length ? "That isn't something Arbitra can know — here is what it can say" : `Nothing to analyse for “${INTENT_LABELS[plan.intent]}”.`, { reasons: unavailable.length ? [] : [st("Try naming a product, a seller or asking about your store.")] });
  }
  const penalty = audit ? penaltyFor(audit.issues) : i.auditorExpected ? CORE_RULES.missingAuditPenalty : 0;
  const score = Math.max(0, lead.confidence.score - penalty);
  const level = confidenceLevelForScore(score);
  const others = specialists.filter((r) => r !== lead);
  const reasons: Statement[] = [
    ...lead.findings.slice(0, 5),
    ...others.map((r) => st(`${r.label}: ${r.verdict ?? r.status} — ${trim(r.headline, 150)}`, r.subjects.flatMap((s) => s.evidenceIds).slice(0, 4))),
    ...(audit ? [st(`EVIDENCE AUDITOR: ${audit.status}${audit.issues[0] ? ` — ${trim(audit.issues[0].text, 150)}` : ""}`, audit.issues.flatMap((x) => x.evidenceIds).slice(0, 5), audit.status === "BLOCK" ? "negative" : audit.status === "CAUTION" ? "warning" : "positive")] : []),
  ];
  const blocked = audit?.status === "BLOCK";
  const policy: PolicyStep[] = [{ rule: "Lead specialist", effect: "keep", detail: `${lead.label}: ${lead.verdict ?? "no verdict"} (no buying verdict for a ${route.kind === "domain" ? "single-domain" : route.kind} objective)`, cap: null }];
  if (blocked) policy.push({ rule: "Evidence Auditor block", effect: "block", detail: "Blocked claims were excluded from the conclusion.", cap: null });
  const nexts = [...(blocked && audit?.issues[0] ? [st(auditFix(audit.issues.find((x) => x.severity === "block")!.code), [], "warning")] : []), ...specialists.map((r) => r.nextAction).filter((s): s is Statement => Boolean(s))];
  return {
    verdict: null,
    label: lead.verdict ? `${lead.label}: ${lead.verdict}` : null,
    subject: lead.subjects[0] ? { kind: lead.subjects[0].kind, id: lead.subjects[0].id, title: lead.subjects[0].title } : null,
    headline: blocked ? `${trim(lead.headline, 170)} — some claims were blocked by the Evidence Auditor` : trim(lead.headline, 220),
    reasons,
    policy,
    confidence: { score, level, factors: [...lead.confidence.factors, ...(penalty ? [{ key: "audit", label: "Evidence Auditor", effect: -penalty, detail: audit ? `${audit.issues.length} issue(s)` : "audit missing" }] : [])], summary: `${level.replace(/_/g, " ")} (${score}/100)${penalty ? ` — auditor −${penalty}` : ""}.` },
    disagreements: [],
    ranking: [],
    nextActions: nexts.filter((s, k) => nexts.findIndex((y) => y.text === s.text) === k && checkRecommendation(s.text).ok).slice(0, 4),
    unavailable: [...unavailable, ...lead.missing.filter((m) => /unavailable|never|not visible|isn't visible|aren't visible/i.test(m.text)).slice(0, 4)],
    baseline: null,
  };
}

/** Requested facts Arbitra can't know are stated as unavailable (Phase 6 hallucination guard). */
function factGuard(plan: AnalystPlan, data: AnalystData, cases: ProductCase[], pool: EvidencePool): Statement[] {
  if (!plan.factRequests.length) return [];
  const ob = data.ownBusiness;
  const ownIds = {
    units: ob?.hasData ? pool.add({ id: "own:units", kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: "Your Seller Hub reports (OWN STORE VERIFIED DATA)", field: "Units sold", value: ob.totals.units, display: num(ob.totals.units), observedAt: ob.period?.end ?? null, href: "/data?tab=sellerhub" }) : null,
    revenue: ob?.hasData ? pool.add({ id: "own:revenue", kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: "Your Seller Hub reports (OWN STORE VERIFIED DATA)", field: "Revenue", value: ob.totals.revenue, display: money(ob.totals.revenue, ob.currency), observedAt: ob.period?.end ?? null }) : null,
    period: ob?.hasData && ob.period ? pool.add({ id: "own:period", kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: "Your Seller Hub reports (OWN STORE VERIFIED DATA)", field: "Data period", value: `${day(ob.period.start)} → ${day(ob.period.end)}`, observedAt: ob.period.end }) : null,
  };
  const facts = answerFactRequests(plan.factRequests, { cases: cases.map((c) => ({ d: c.d, ids: c.ids })), ownBusiness: ob, ownBusinessIds: ownIds, pool });
  return [...facts.unavailable, ...facts.statements];
}

// ===========================================================================
// Optional narrative (local model) — accepted only if fully grounded
// ===========================================================================

export async function withCoreNarrative(run: MultiAgentRunResult, provider: AnalystLanguageProvider, timeoutMs = 20_000): Promise<MultiAgentRunResult> {
  if (provider.id === DETERMINISTIC_PROVIDER.id || !provider.isConfigured()) return run;
  const c = run.core;
  const statements = [...c.reasons, ...c.nextActions].map((s) => s.text);
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const text = await Promise.race([
      provider.narrate({ evidence: run.evidence.slice(0, 50).map(({ id, source, provenance, observedAt, display }) => ({ id, source, provenance, observedAt, display })), question: run.objective, headline: c.headline, statements, verdict: c.label, confidence: c.confidence.summary, unavailable: c.unavailable.map((s) => s.text) }),
      new Promise<null>((r) => {
        timer = setTimeout(() => r(null), timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
    if (!text) return { ...run, notes: [...run.notes, `${provider.label} returned no narrative — showing the structured result.`] };
    const sources = [c.headline, ...statements, ...c.unavailable.map((s) => s.text), c.confidence.summary, String(c.confidence.score), ...run.evidence.map((e) => `${e.display} ${e.field}`)];
    const check = acceptGroundedText(text, sources);
    const action = checkRecommendation(text);
    if (!check.ok || !action.ok) return { ...run, notes: [...run.notes, `${provider.label} narrative rejected (${[...check.reasons, ...(action.ok ? [] : [`claims an action: ${action.violation}`])].join("; ")}) — showing the structured result only.`] };
    return { ...run, provider: { id: provider.id, narrative: text.trim() } };
  } catch {
    return { ...run, notes: [...run.notes, `${provider.label} unavailable — showing the structured result.`] };
  }
}
