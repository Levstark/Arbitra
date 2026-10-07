import type { EvidencePool } from "@/lib/analyst/provenance";
import type { EvidenceKind, EvidenceRef, Statement } from "@/lib/analyst/types";
import type { ExternalFreshness } from "./contract";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LABELS, type ExternalSignalClass, type StoredExternalObservation } from "./types";

/**
 * External observations → Arbitra evidence (pure, client-safe).
 * The analyst and the agents never touch the network: the server loads the user's STORED
 * external observations into `AnalystData.external`, and these helpers turn them into citable
 * evidence with EXTERNAL / THIRD-PARTY provenance and plain statements that always carry their
 * limits ("social interest — never sales"). Nothing here changes a score, a verdict or the
 * analyst's confidence — external evidence is context, bounded by the existing rules.
 */

export interface ExternalEvidenceItem extends StoredExternalObservation {
  /** The previous value of the same metric for the same subject (history), when there is one. */
  previousValue: number | string | null;
  previousCapturedAt: string | null;
  freshness: ExternalFreshness;
}

export interface ExternalBrief {
  items: ExternalEvidenceItem[];
  /** Connectors that have no stored observation for the products in focus (names only). */
  notCollected: string[];
}

export const EXTERNAL_EVIDENCE_KIND: Record<ExternalSignalClass, EvidenceKind> = {
  social_interest: "external_social",
  news_attention: "external_news",
  company_registration: "external_company",
  fx_reference: "external_fx",
  product_reference: "external_product",
  third_party_reviews: "external_reviews",
};

export const EXTERNAL_KINDS = new Set<EvidenceKind>(Object.values(EXTERNAL_EVIDENCE_KIND));

/** True for evidence that is an external proxy (social interest, news, registry…) — never sales or demand. */
export const isExternalEvidence = (e: Pick<EvidenceRef, "kind">) => EXTERNAL_KINDS.has(e.kind);
export const isSocialEvidence = (e: Pick<EvidenceRef, "kind">) => e.kind === "external_social";
export const isNewsEvidence = (e: Pick<EvidenceRef, "kind">) => e.kind === "external_news";
export const isCompanyEvidence = (e: Pick<EvidenceRef, "kind">) => e.kind === "external_company";
export const isFxEvidence = (e: Pick<EvidenceRef, "kind">) => e.kind === "external_fx";

/** The time that decides freshness: the rate date for FX, otherwise when Arbitra fetched it. */
export function evidenceTime(o: Pick<StoredExternalObservation, "signalClass" | "observedAt" | "capturedAt">): string {
  return o.signalClass === "fx_reference" && o.observedAt ? o.observedAt : o.capturedAt;
}

export function externalEvidenceId(o: Pick<StoredExternalObservation, "id">): string {
  return `x:${o.id}`;
}

/** The raw observed value as text, with its unit ("unavailable" when missing — never guessed). */
export function display(o: Pick<StoredExternalObservation, "rawValue" | "signalClass" | "unit">): string {
  if (o.rawValue === null) return "unavailable";
  if (typeof o.rawValue === "number") {
    const n = o.signalClass === "fx_reference" ? String(o.rawValue) : o.rawValue.toLocaleString("en-GB");
    return o.unit && o.unit !== "count" ? `${n} ${o.unit}` : n;
  }
  return o.rawValue;
}

/** Adds one external observation to an evidence pool and returns its id. */
export function addExternalEvidence(pool: EvidencePool, o: StoredExternalObservation, subject?: string | null): string {
  const meta = EXTERNAL_PROVIDERS[o.provider];
  return pool.add({
    id: externalEvidenceId(o),
    kind: EXTERNAL_EVIDENCE_KIND[o.signalClass],
    provenance: o.provenance,
    source: `${meta.label} — ${SIGNAL_CLASS_LABELS[o.signalClass].toLowerCase()} (${o.provider === "open_food_facts" || o.provider === "descripio" ? "third-party" : "external"}; query “${o.query}”)`,
    field: o.metricLabel,
    value: o.rawValue,
    display: display(o),
    subject: subject ?? null,
    productId: o.productId,
    observedAt: evidenceTime(o),
    confidence: o.confidence,
    recordId: o.id,
    href: o.productId ? `/products/${o.productId}#external` : "/settings#external",
    note: o.interpretation,
  });
}

/**
 * Items for one product, plus — when `includeGlobal` — your global FX reference rates. Other
 * global records (a company looked up without a product, a barcode lookup) are never attached to
 * an unrelated product.
 */
export function itemsFor(brief: ExternalBrief | null | undefined, productId: string | null, includeGlobal = false): ExternalEvidenceItem[] {
  if (!brief) return [];
  return brief.items.filter((i) => i.productId === productId || (includeGlobal && i.productId === null && i.signalClass === "fx_reference"));
}

/**
 * The supplier price's currency vs the currency the product SELLS in (the sold-data research
 * currency first; for a supplier-capture product the capture's own currency is NOT the selling
 * currency, so the user's settings currency is used). Returns "USD→GBP" or null when they match
 * or either side is unknown. Pure.
 */
export function currencyMismatch(
  d: { currency: string; isCaptureProduct?: boolean; evidence?: { supplier?: { currency?: string | null } | null; research?: { currency?: string | null } | null } | null },
  settingsCurrency: string,
): { from: string; to: string; pair: string } | null {
  const from = d.evidence?.supplier?.currency?.toUpperCase() ?? null;
  const to = (d.evidence?.research?.currency ?? (d.isCaptureProduct ? settingsCurrency : d.currency) ?? settingsCurrency)?.toUpperCase() ?? null;
  return from && to && from !== to ? { from, to, pair: `${from}→${to}` } : null;
}

const trend = (i: ExternalEvidenceItem): string => {
  if (typeof i.rawValue !== "number" || typeof i.previousValue !== "number" || !i.previousCapturedAt) return "";
  const d = i.rawValue - i.previousValue;
  if (d === 0) return ` (unchanged since ${i.previousCapturedAt.slice(0, 10)})`;
  return ` (${d > 0 ? "up" : "down"} from ${i.previousValue.toLocaleString("en-GB")} on ${i.previousCapturedAt.slice(0, 10)})`;
};

const stale = (i: ExternalEvidenceItem) => (i.freshness === "STALE" ? ` — STALE (fetched ${evidenceTime(i).slice(0, 10)})` : "");

export interface ExternalStatements {
  /** Social interest + news attention: context, never demand. */
  context: Statement[];
  /** Risk-relevant items: company status / overdue filings, risk-term news. */
  risks: Statement[];
  /** FX: currency normalisation of supplier costs. */
  profit: Statement[];
  /** Product reference / third-party data. */
  reference: Statement[];
  /** What wasn't collected (stated, never guessed). */
  missing: Statement[];
}

/**
 * Plain statements for one product's external evidence. Every sentence states its limit; none
 * claims sales, demand, reliability or an effect on the user's business.
 */
export function externalStatements(pool: EvidencePool, items: ExternalEvidenceItem[], opts: { subject?: string | null; supplierCurrency?: string | null; currency?: string | null; notCollected?: string[] } = {}): ExternalStatements {
  const out: ExternalStatements = { context: [], risks: [], profit: [], reference: [], missing: [] };
  const by = (provider: string, metric: string) => items.find((i) => i.provider === provider && i.metric === metric) ?? null;
  const add = (i: ExternalEvidenceItem) => addExternalEvidence(pool, i, opts.subject);

  const vids = by("youtube", "recent_video_count");
  if (vids) {
    const views = by("youtube", "sample_view_count_sum");
    const ids = [add(vids), ...(views ? [add(views)] : [])];
    out.context.push({ text: `YouTube social interest for “${vids.query}”: ${display(vids)} recent video${vids.rawValue === 1 ? "" : "s"}${trend(vids)}${views && views.rawValue !== null ? `, ${display(views)} across the sample` : ""}${stale(vids)} — social interest only, never sales or demand.`, evidenceIds: ids, tone: "neutral" });
  }
  const news = by("gdelt", "article_count");
  if (news) {
    out.context.push({ text: `News attention (GDELT) for “${news.query}”: ${display(news)} distinct article${news.rawValue === 1 ? "" : "s"}${trend(news)}${stale(news)} — news volume is attention, never demand.`, evidenceIds: [add(news)], tone: "neutral" });
    const risky = by("gdelt", "risk_article_count");
    if (risky && typeof risky.rawValue === "number" && risky.rawValue > 0) {
      const terms = [...new Set(((risky.details.riskArticles as Array<{ riskTerms?: string[] }> | undefined) ?? []).flatMap((a) => a.riskTerms ?? []))].slice(0, 4);
      out.risks.push({ text: `${risky.rawValue} recent news article${risky.rawValue === 1 ? "" : "s"} about “${risky.query}” mention supply / logistics / market risk terms${terms.length ? ` (${terms.join(", ")})` : ""}${stale(risky)} — worth checking; no effect on your sales or costs is assumed.`, evidenceIds: [add(risky)], tone: "warning" });
    }
  }
  const status = by("companies_house", "company_status");
  if (status) {
    const name = String(status.details.companyName ?? status.query);
    const risky = typeof status.rawValue === "string" && status.rawValue !== "active";
    out.risks.push({ text: `Companies House: “${name}” (${status.sourceId}) is ${status.rawValue ?? "of unknown status"}${stale(status)}${risky ? " — a supplier risk to check before relying on it" : ""}. Registration is never a guarantee of reliability.`, evidenceIds: [add(status)], tone: risky ? "warning" : "neutral" });
    const filings = by("companies_house", "filings_overdue");
    if (filings && typeof filings.rawValue === "string" && filings.rawValue !== "none") out.risks.push({ text: `Companies House shows overdue ${filings.rawValue} for “${name}” — worth asking the supplier about.`, evidenceIds: [add(filings)], tone: "warning" });
  }
  const fx = items.filter((i) => i.provider === "fx" && i.metric === "fx_rate");
  const want = opts.supplierCurrency && opts.currency && opts.supplierCurrency !== opts.currency ? `${opts.supplierCurrency}→${opts.currency}` : null;
  for (const r of fx) {
    if (want && r.query !== want) continue;
    out.profit.push({ text: `Reference FX ${r.query}: ${display(r)} dated ${evidenceTime(r).slice(0, 10)}${stale(r)} — your bank or supplier will charge a different rate.`, evidenceIds: [add(r)], tone: r.freshness === "STALE" ? "warning" : "neutral" });
  }
  if (want && !fx.some((r) => r.query === want)) out.missing.push({ text: `No ${want} reference rate stored — the supplier cost isn't currency-normalised (Profit Intelligence → currency converter).`, evidenceIds: [], tone: "warning" });
  const off = by("open_food_facts", "product_record");
  if (off) out.reference.push({ text: `Open Food Facts (community data) has a record for barcode ${off.sourceId}${off.missingFields.length ? ` — missing: ${off.missingFields.join(", ")}` : ""}. Not official manufacturer data.`, evidenceIds: [add(off)], tone: "neutral" });
  const reviews = by("descripio", "review_summary");
  if (reviews) out.reference.push({ text: `THIRD-PARTY REVIEW DATA: ${display(reviews)} — not Amazon-official, and review counts are never sales.`, evidenceIds: [add(reviews)], tone: "neutral" });
  for (const n of opts.notCollected ?? []) out.missing.push({ text: `${n}: not collected for this product yet.`, evidenceIds: [], tone: "neutral" });
  return out;
}
