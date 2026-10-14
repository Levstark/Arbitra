import { formatDay } from "@/lib/domain/format";
import type { DataSource } from "@/lib/domain/types";
import { SOURCE_LABELS } from "@/lib/domain/types";
import type { EvidenceKind, EvidenceRef, Freshness, ProvenanceClass } from "./types";

/**
 * Provenance + evidence helpers for the analyst. Pure.
 *
 * Mapping rules (never upgrade a value's provenance):
 *  - Seller Hub data about YOUR store → OWN STORE VERIFIED DATA
 *  - eBay Product Research, supplier sheets, Google Trends exports → IMPORTED
 *  - Browser Companion captures → DIRECTLY OBSERVED
 *  - official APIs → MARKETPLACE API
 *  - scores, calculations, themes Arbitra derived → INFERRED
 *  - demo → DEMO; missing → UNAVAILABLE
 */

export function provenanceForSource(source: DataSource | null | undefined, opts: { ownStore?: boolean; viaCompanion?: boolean } = {}): ProvenanceClass {
  if (opts.viaCompanion) return "DIRECTLY_OBSERVED";
  switch (source) {
    case "seller_hub":
      return opts.ownStore === false ? "IMPORTED" : "OWN_STORE_VERIFIED";
    case "ebay_product_research":
    case "google_trends":
    case "supplier_observation":
      return "IMPORTED";
    case "browser_observed":
      return "DIRECTLY_OBSERVED";
    case "user":
    case "csv_import":
      return "USER_SUPPLIED";
    case "ebay_api":
    case "ebay_insights":
    case "amazon_api":
    case "keepa":
    case "observed":
    case "cached":
      return "MARKETPLACE_API";
    case "estimated":
      return "INFERRED";
    case "demo":
      return "DEMO";
    default:
      return "UNAVAILABLE";
  }
}

export function sourceLabel(source: DataSource | null | undefined): string {
  if (!source) return "Unknown source";
  if (source === "ebay_product_research") return "eBay Product Research (user supplied)";
  if (source === "google_trends") return "Google Trends (search interest — not sales)";
  if (source === "seller_hub") return "Your Seller Hub reports";
  return SOURCE_LABELS[source] ?? source;
}

/** Reliability of a provenance class for the analyst's confidence engine (0–1). */
export const PROVENANCE_WEIGHT: Record<ProvenanceClass, number> = {
  OWN_STORE_VERIFIED: 0.95,
  MARKETPLACE_API: 0.9,
  IMPORTED: 0.8,
  DIRECTLY_OBSERVED: 0.75,
  USER_SUPPLIED: 0.7,
  INFERRED: 0.4,
  EXTERNAL_API: 0.6,
  THIRD_PARTY: 0.45,
  DEMO: 0.2,
  UNAVAILABLE: 0,
};

const DAY = 86_400_000;

export function freshnessOf(observedAt: string | null | undefined, now: Date): Freshness {
  if (!observedAt) return "UNKNOWN";
  const t = Date.parse(observedAt);
  if (!Number.isFinite(t)) return "UNKNOWN";
  const days = (now.getTime() - t) / DAY;
  if (days < 2) return "FRESH";
  if (days < 7) return "RECENT";
  if (days <= 28) return "AGING";
  return "STALE";
}

export function ageInDays(observedAt: string | null | undefined, now: Date): number | null {
  if (!observedAt) return null;
  const t = Date.parse(observedAt);
  return Number.isFinite(t) ? Math.max(0, (now.getTime() - t) / DAY) : null;
}

// ---------------------------------------------------------------------------
// Formatting (never shows NaN / undefined; missing → "unavailable")
// ---------------------------------------------------------------------------

export const UNAVAILABLE_TEXT = "unavailable";

export function money(n: number | null | undefined, currency = "GBP"): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return UNAVAILABLE_TEXT;
  const sym = currency === "GBP" ? "£" : currency === "EUR" ? "€" : currency === "USD" ? "$" : `${currency} `;
  return `${n < 0 ? "−" : ""}${sym}${Math.abs(n).toFixed(2)}`;
}

/** Percentages default to whole numbers — estimates don't deserve a decimal place. */
export function pct(n: number | null | undefined, dp = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return UNAVAILABLE_TEXT;
  const f = Math.round(n * 10 ** dp) / 10 ** dp;
  return `${f}%`;
}

export function num(n: number | null | undefined, dp = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return UNAVAILABLE_TEXT;
  const f = Math.round(n * 10 ** dp) / 10 ** dp;
  return f.toLocaleString("en-GB");
}

export function score(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return UNAVAILABLE_TEXT;
  return `${Math.round(n)}/100`;
}

export function day(iso: string | null | undefined): string {
  if (!iso) return "date unknown";
  const t = Date.parse(iso);
  // UK style ("15 Oct 2026"), in UTC so the server and the browser agree
  return Number.isFinite(t) ? formatDay(iso) : "date unknown";
}

// ---------------------------------------------------------------------------
// Evidence pool
// ---------------------------------------------------------------------------

export interface EvidenceInput {
  id: string;
  kind: EvidenceKind;
  provenance: ProvenanceClass;
  source: string;
  field: string;
  value: string | number | boolean | null;
  display?: string;
  subject?: string | null;
  productId?: string | null;
  sellerKey?: string | null;
  observedAt?: string | null;
  confidence?: number | null;
  recordId?: string | null;
  href?: string | null;
  note?: string | null;
  timeless?: boolean;
}

/** Collects evidence for one answer; ids are unique, values never fabricated. */
export class EvidencePool {
  private readonly map = new Map<string, EvidenceRef>();
  constructor(private readonly now: Date) {}

  add(e: EvidenceInput): string {
    if (this.map.has(e.id)) return e.id;
    const unavailable = e.value === null || e.value === undefined;
    const ref: EvidenceRef = {
      id: e.id,
      kind: e.kind,
      provenance: unavailable ? "UNAVAILABLE" : e.provenance,
      source: e.source,
      subject: e.subject ?? null,
      productId: e.productId ?? null,
      sellerKey: e.sellerKey ?? null,
      field: e.field,
      value: unavailable ? null : e.value,
      display: unavailable ? UNAVAILABLE_TEXT : (e.display ?? String(e.value)),
      observedAt: e.observedAt ?? null,
      freshness: e.timeless ? "TIMELESS" : freshnessOf(e.observedAt ?? null, this.now),
      confidence: e.confidence ?? null,
      recordId: e.recordId ?? null,
      href: e.href ?? null,
      note: e.note ?? null,
    };
    this.map.set(e.id, ref);
    return e.id;
  }

  /** Adds only when the value is known; returns the id or null. */
  addKnown(e: EvidenceInput): string | null {
    if (e.value === null || e.value === undefined || (typeof e.value === "number" && !Number.isFinite(e.value))) return null;
    return this.add(e);
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  get(id: string): EvidenceRef | undefined {
    return this.map.get(id);
  }

  merge(refs: EvidenceRef[]) {
    for (const r of refs) if (!this.map.has(r.id)) this.map.set(r.id, r);
  }

  all(): EvidenceRef[] {
    return [...this.map.values()];
  }

  /** Only the evidence actually cited (plus anything listed in `extra`). */
  cited(ids: Iterable<string>): EvidenceRef[] {
    const want = new Set(ids);
    return this.all().filter((r) => want.has(r.id));
  }
}

/** Is a statement resting only on inferred/demo/unavailable evidence? */
export function isInferredOnly(ids: string[], pool: { get(id: string): EvidenceRef | undefined }): boolean {
  if (!ids.length) return false;
  return ids.every((id) => {
    const p = pool.get(id)?.provenance;
    return p === "INFERRED" || p === "DEMO" || p === "UNAVAILABLE" || p === undefined;
  });
}
