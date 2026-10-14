import { computeConfidence, providerReliability, type Confidence } from "@/lib/intelligence/core";
import { detectKind, mapColumns } from "./detect";
import { ROW_NORMALIZERS, type NormalizeContext } from "./normalize";
import { stripPii } from "./privacy";
import { extractResearchText, hasResearchValues } from "./research-text";
import { normaliseHeader, parseDate, parseDelimited } from "./text";
import { parseGoogleTrends } from "./trends";
import { IMPORT_KIND_LABELS, SOURCE_FOR_KIND, type Detection, type ImportKind, type ImportSummary, type NormalizedRecord, type ProcessedImport, type RowIssue, type SourceType } from "./types";

/**
 * The ingestion pipeline: table → detect report type → strip buyer personal data →
 * map columns → normalise rows → validate (duplicates, currency, staleness, impossible
 * values) → summary with data confidence. Pure: runs in the browser for the preview and on
 * the server again before anything is stored.
 */

export interface ProcessOptions {
  fileName: string | null;
  sourceType: SourceType;
  fileHash?: string | null;
  /** Skip detection and treat the data as this kind. */
  kind?: ImportKind | null;
  now?: Date;
  defaultCurrency?: string;
  marketplace?: string;
  productId?: string | null;
  relatedTerms?: string[];
}

export type ProcessResult = { ok: true; result: ProcessedImport } | { ok: false; error: string; detection: Detection | null };

/** Days after which an observation is flagged stale (and its confidence reduced). */
export const STALE_AFTER_DAYS: Partial<Record<ImportKind, number>> = {
  product_research: 30,
  supplier_products: 7,
  google_trends: 45,
  seller_hub_traffic: 120,
  seller_hub_marketing: 120,
};

const MAX_ISSUES = 200;
const MAX_ROWS = 20_000;

function ctxFor(kind: ImportKind, opts: ProcessOptions, now: Date, period: { start: string | null; end: string | null }): NormalizeContext {
  return {
    kind,
    sourceType: opts.sourceType,
    fileName: opts.fileName,
    fileHash: opts.fileHash ?? null,
    importedAt: now.toISOString(),
    defaultCurrency: opts.defaultCurrency ?? "GBP",
    marketplace: opts.marketplace ?? "EBAY_GB",
    productId: opts.productId ?? null,
    periodStart: period.start,
    periodEnd: period.end,
  };
}

/** Report period from preamble lines such as "From: 01/09/2026 To: 30/09/2026". */
export function periodFromPreamble(lines: string[][]): { start: string | null; end: string | null } {
  const dates: string[] = [];
  for (const row of lines) {
    for (const cell of row) {
      for (const part of cell.split(/\s+(?:to|-|–)\s+|\s*(?:from|to)\s*:\s*/i)) {
        const d = parseDate(part.replace(/^(from|to|date range|period)\s*:?\s*/i, ""));
        if (d) dates.push(d);
      }
    }
  }
  if (!dates.length) return { start: null, end: null };
  dates.sort();
  return { start: dates[0], end: dates[dates.length - 1] };
}

function observedOf(r: NormalizedRecord): string {
  return r.provenance.observedAt;
}

function currencyOfRecord(r: NormalizedRecord): string | null {
  return "currency" in r ? r.currency : null;
}

function finalise(kind: ImportKind, opts: ProcessOptions, now: Date, records: NormalizedRecord[], issues: RowIssue[], rowsTotal: number, extra: { piiColumnsRemoved: string[]; ignoredColumns: string[]; period: { start: string | null; end: string | null } }, detection: Detection | null): ProcessedImport {
  // duplicates inside the file
  const seen = new Set<string>();
  let duplicates = 0;
  const unique: NormalizedRecord[] = [];
  for (const r of records) {
    if (seen.has(r.dedupeKey)) {
      duplicates++;
      issues.push({ row: r.provenance.rawRef?.row ?? null, severity: "warning", code: "DUPLICATE_ROW", message: "Duplicate of an earlier row — skipped" });
      continue;
    }
    seen.add(r.dedupeKey);
    unique.push(r);
  }

  // one currency per import: keep the majority, skip the rest (mixing would corrupt totals)
  const counts = new Map<string, number>();
  for (const r of unique) {
    const c = currencyOfRecord(r);
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const majority = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const kept = unique.filter((r) => {
    const c = currencyOfRecord(r);
    if (c && majority && c !== majority) {
      issues.push({ row: r.provenance.rawRef?.row ?? null, severity: "error", code: "INCONSISTENT_CURRENCY", message: `Row in ${c} skipped — this import is in ${majority}` });
      return false;
    }
    return true;
  });

  // staleness
  const staleDays = STALE_AFTER_DAYS[kind];
  let stale = false;
  if (staleDays) {
    for (const r of kept) {
      const ageDays = (now.getTime() - Date.parse(observedOf(r))) / 86_400_000;
      if (ageDays > staleDays) {
        stale = true;
        r.provenance.confidence = Math.round(r.provenance.confidence * (ageDays > staleDays * 3 ? 0.5 : 0.75) * 100) / 100;
      }
    }
    if (stale) issues.push({ row: null, severity: "warning", code: "STALE", message: `Some observations are older than ${staleDays} days — their confidence has been reduced` });
  }

  const errors = issues.filter((i) => i.severity === "error" && i.row !== null).length;
  const rowsImported = kept.length;
  const rowsSkipped = Math.max(0, rowsTotal - rowsImported - duplicates);
  const observed = kept.map(observedOf).sort();
  const newest = observed[observed.length - 1] ?? null;
  // Seller Hub reports are verified historical records of your own store: their age doesn't make
  // them less accurate, so freshness is judged on the import itself. Market observations
  // (research, supplier, trends) are judged on when they were observed.
  const ownStore = kind.startsWith("seller_hub");
  const confidence: Confidence = computeConfidence({
    freshnessHours: ownStore ? 0 : newest ? Math.max(0, (now.getTime() - Date.parse(newest)) / 3_600_000) : null,
    supportingPoints: rowsImported,
    pointsForFullSupport: ownStore ? 5 : 1,
    providerReliability: providerReliability(SOURCE_FOR_KIND[kind]) * (rowsTotal ? Math.max(0.5, 1 - errors / Math.max(1, rowsTotal)) : 1),
  });
  if (ownStore && rowsImported) confidence.reasons.unshift("Your own Seller Hub data — verified for your store, historical (not live)");
  if (stale) confidence.reasons.push("Contains stale observations");

  const warnings = [...new Set(issues.filter((i) => i.severity === "warning" || i.row === null).map((i) => (i.row === null ? i.message : i.code === "DUPLICATE_ROW" ? "Duplicate rows were skipped" : i.code === "NOT_A_SALE" ? "Non-sale lines (refunds, payouts, other fees) were skipped" : i.code === "MALFORMED" ? "Summary/footer lines were skipped" : i.code === "COLUMN_MISMATCH" ? "Rows with more values than the header were skipped (check for unquoted commas)" : i.message)))].slice(0, 20);
  if (extra.piiColumnsRemoved.length) warnings.unshift(`Removed ${extra.piiColumnsRemoved.length} column${extra.piiColumnsRemoved.length === 1 ? "" : "s"} of buyer personal data before import`);

  const summary: ImportSummary = {
    kind,
    sourceType: opts.sourceType,
    fileName: opts.fileName,
    rowsTotal,
    rowsImported,
    rowsSkipped,
    duplicates,
    warnings,
    issues: issues.slice(0, MAX_ISSUES),
    piiColumnsRemoved: extra.piiColumnsRemoved,
    ignoredColumns: extra.ignoredColumns,
    periodStart: extra.period.start ?? observed[0] ?? null,
    periodEnd: extra.period.end ?? newest,
    currency: majority,
    stale,
    confidence,
  };
  return { kind, sourceType: opts.sourceType, fileName: opts.fileName, fileHash: opts.fileHash ?? null, records: kept, summary, detection };
}

/** Process a table of cells (from CSV, XLSX, JSON or paste). */
export function processTable(rowsIn: string[][], opts: ProcessOptions): ProcessResult {
  const now = opts.now ?? new Date();
  const rows = rowsIn.slice(0, MAX_ROWS + 20);
  if (!rows.length) return { ok: false, error: "The file is empty.", detection: null };
  const detection = detectKind(rows, opts.kind ?? null);
  if (!detection.kind) {
    const alt = detection.alternatives[0];
    return {
      ok: false,
      error: alt ? `Couldn't confidently recognise this file (closest: ${IMPORT_KIND_LABELS[alt.kind]}). Choose the report type to import it.` : "Couldn't recognise this file. Choose the report type, or use one of the import templates.",
      detection,
    };
  }
  const kind = detection.kind;

  if (kind === "google_trends") {
    const ctx = ctxFor(kind, opts, now, { start: null, end: null });
    const { records, issues } = parseGoogleTrends(rows, detection.headerRow, ctx, opts.relatedTerms ?? []);
    return { ok: true, result: finalise(kind, opts, now, records, issues, records.length + issues.filter((i) => i.severity === "error").length, { piiColumnsRemoved: [], ignoredColumns: [], period: { start: null, end: null } }, detection) };
  }

  const header = rows[detection.headerRow];
  const data = rows.slice(detection.headerRow + 1);
  const period = periodFromPreamble(rows.slice(0, detection.headerRow));
  const privacy = stripPii(header, data, { allowNotes: kind === "product_research" || kind === "supplier_products" });
  const map = mapColumns(privacy.header, kind);
  const mappedIdx = new Set(Object.values(map));
  const ignoredColumns = privacy.header.filter((h, i) => !mappedIdx.has(i) && h.trim()).slice(0, 50);
  const normalize = ROW_NORMALIZERS[kind];
  if (!normalize) return { ok: false, error: `No importer for ${IMPORT_KIND_LABELS[kind]}.`, detection };
  const ctx = ctxFor(kind, opts, now, period);
  const records: NormalizedRecord[] = [];
  const issues: RowIssue[] = [];
  if (data.length > MAX_ROWS) issues.push({ row: null, severity: "warning", code: "MALFORMED", message: `Only the first ${MAX_ROWS.toLocaleString("en-GB")} rows were read` });
  const width = header.length;
  privacy.rows.slice(0, MAX_ROWS).forEach((row, i) => {
    const rowNo = detection.headerRow + 2 + i;
    // more filled cells than the header has columns: values would be read from the wrong columns
    // (typically an unquoted thousands separator such as 1,234.50) — skip and say so, never import shifted values
    const raw = data[i];
    if (raw && raw.length > width && raw.slice(width).some((c) => c.trim() !== "")) {
      issues.push({ row: rowNo, severity: "error", code: "COLUMN_MISMATCH", message: `Row ${rowNo} has ${raw.length} values but the header has ${width} columns, so its values would land in the wrong columns (often an unquoted comma such as 1,234.50). Row skipped — quote that value or remove the thousands separator.` });
      return;
    }
    const res = normalize(row, rowNo, map, ctx);
    issues.push(...res.issues);
    if (res.record) records.push(res.record);
  });
  return { ok: true, result: finalise(kind, opts, now, records, issues, Math.min(data.length, MAX_ROWS), { piiColumnsRemoved: privacy.removed, ignoredColumns, period }, detection) };
}

/** Delimited text or a pasted Product Research summary. */
export function processText(text: string, opts: ProcessOptions): ProcessResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: "Nothing to import.", detection: null };
  const table = parseDelimited(trimmed);
  const looksTabular = table.length >= 2 && table[0].length >= 2;
  if (!looksTabular && (opts.kind === "product_research" || !opts.kind)) {
    const values = extractResearchText(trimmed);
    if (hasResearchValues(values)) return { ok: false, error: "This looks like a Product Research summary — use the Research Capture form (it reads these values for you).", detection: null };
  }
  return processTable(table, opts);
}

/** A single record from a form (manual entry or a companion capture), keyed by canonical field names. */
export function processFields(kind: Exclude<ImportKind, "google_trends">, fields: Record<string, string | number | null | undefined>, opts: Omit<ProcessOptions, "kind">): ProcessResult {
  const now = opts.now ?? new Date();
  const keys = Object.keys(fields).filter((k) => fields[k] !== null && fields[k] !== undefined && String(fields[k]).trim() !== "");
  const row = keys.map((k) => String(fields[k]));
  const map = Object.fromEntries(keys.map((k, i) => [k, i]));
  const normalize = ROW_NORMALIZERS[kind];
  if (!normalize) return { ok: false, error: "Unsupported capture type.", detection: null };
  const ctx = ctxFor(kind, { ...opts, kind }, now, { start: null, end: null });
  const res = normalize(row, 1, map, ctx);
  return { ok: true, result: finalise(kind, { ...opts, kind }, now, res.record ? [res.record] : [], res.issues, 1, { piiColumnsRemoved: [], ignoredColumns: [], period: { start: null, end: null } }, null) };
}

/** JSON: an array of objects (or { rows: [...] }). Keys become the header. */
export function processJson(json: unknown, opts: ProcessOptions): ProcessResult {
  const arr = Array.isArray(json) ? json : json && typeof json === "object" && Array.isArray((json as { rows?: unknown }).rows) ? (json as { rows: unknown[] }).rows : null;
  if (!arr || !arr.length) return { ok: false, error: "Expected a JSON array of objects.", detection: null };
  const keys: string[] = [];
  for (const o of arr.slice(0, MAX_ROWS)) if (o && typeof o === "object") for (const k of Object.keys(o)) if (!keys.includes(k)) keys.push(k);
  const rows = [keys, ...arr.slice(0, MAX_ROWS).map((o) => keys.map((k) => {
    const v = o && typeof o === "object" ? (o as Record<string, unknown>)[k] : null;
    return v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  }))];
  return processTable(rows, opts);
}

/** Header helper for templates/tests. */
export const TEMPLATES: Record<"product_research" | "supplier_products", string[]> = {
  product_research: ["query", "marketplace", "period", "avg sold price", "sold price min", "sold price max", "sell through %", "total sold", "total sellers", "avg shipping", "free shipping %", "trend", "filters", "notes", "captured at"],
  supplier_products: ["supplier", "product url", "supplier sku", "title", "price", "postage", "estimated delivery", "stock status", "variation", "brand", "captured at"],
};

export function templateCsv(kind: keyof typeof TEMPLATES): string {
  return `${TEMPLATES[kind].join(",")}\n`;
}

export { normaliseHeader };
