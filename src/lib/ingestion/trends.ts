import { provenance, type NormalizeContext } from "./normalize";
import { cleanText, dedupeKey, parseDate } from "./text";
import type { RowIssue, TrendDirection, TrendPoint, TrendRecord } from "./types";

/**
 * Google Trends — the free "Download CSV" export (multiTimeline.csv) or manually captured
 * points. Search interest is RELATIVE (0–100) and is only ever one signal: it is never
 * treated as marketplace sales.
 */

export const TRENDS_CAVEAT = "Google Trends shows relative search interest (0–100), not sales. Arbitra uses it as one signal only.";

/** Direction from first vs last quarter averages (needs at least 4 points with values). */
export function trendDirection(points: TrendPoint[]): { direction: TrendDirection; changePct: number | null } {
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (vals.length < 4) return { direction: "insufficient", changePct: null };
  const q = Math.max(1, Math.floor(vals.length / 4));
  const first = vals.slice(0, q).reduce((a, b) => a + b, 0) / q;
  const last = vals.slice(-q).reduce((a, b) => a + b, 0) / q;
  if (first === 0 && last === 0) return { direction: "flat", changePct: 0 };
  const changePct = first === 0 ? 100 : Math.round(((last - first) / first) * 1000) / 10;
  return { direction: changePct >= 15 ? "rising" : changePct <= -15 ? "falling" : "flat", changePct };
}

function parseTrendValue(v: string | undefined): number | null {
  if (v === undefined) return null;
  const s = v.trim();
  if (s === "<1") return null; // below Google's reporting threshold — not zero
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

/** Parse a Google Trends export table. One record per keyword column. */
export function parseGoogleTrends(rows: string[][], headerRow: number, ctx: NormalizeContext, relatedTerms: string[] = []): { records: TrendRecord[]; issues: RowIssue[] } {
  const issues: RowIssue[] = [];
  const header = rows[headerRow] ?? [];
  const records: TrendRecord[] = [];
  for (let col = 1; col < header.length; col++) {
    const label = header[col] ?? "";
    const m = label.match(/^(.*?):\s*\((.*)\)\s*$/);
    const keyword = cleanText(m ? m[1] : label, 120);
    const geo = cleanText(m ? m[2] : null, 80);
    if (!keyword) continue;
    const points: TrendPoint[] = [];
    for (let r = headerRow + 1; r < rows.length; r++) {
      const d = parseDate(rows[r][0] ?? "");
      if (!d) {
        if ((rows[r][0] ?? "").trim()) issues.push({ row: r + 1, severity: "warning", code: "INVALID_DATE", message: `Unreadable date "${rows[r][0]}"` });
        continue;
      }
      points.push({ date: d.slice(0, 10), value: parseTrendValue(rows[r][col]) });
    }
    if (points.length < 2) {
      issues.push({ row: null, severity: "error", code: "MISSING_REQUIRED", message: `"${keyword}" has fewer than two data points` });
      continue;
    }
    points.sort((a, b) => a.date.localeCompare(b.date));
    const { direction, changePct } = trendDirection(points);
    const dateFrom = points[0].date;
    const dateTo = points[points.length - 1].date;
    records.push({
      kind: "trend",
      dedupeKey: dedupeKey("trend", [keyword, geo, dateFrom, dateTo, points.map((p) => p.value ?? "").join(","), ...(ctx.productId ? [ctx.productId] : [])]),
      keyword,
      geo,
      dateFrom,
      dateTo,
      points,
      direction,
      changePct,
      relatedTerms: relatedTerms.slice(0, 25),
      productId: ctx.productId,
      provenance: provenance(ctx, headerRow + 1, `${dateTo}T00:00:00.000Z`, direction === "insufficient" ? 0.5 : 1),
    });
  }
  if (!records.length && !issues.length) issues.push({ row: null, severity: "error", code: "MALFORMED", message: "No keyword columns found in this Google Trends file" });
  return { records, issues };
}

/** Related queries export ("TOP" / "RISING" sections of term,value lines) → plain list of terms. */
export function parseRelatedTerms(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || /^(top|rising|category:)/i.test(t)) continue;
    const term = t.split(",")[0]?.trim();
    if (term && !/^\d+%?$/.test(term) && !out.includes(term)) out.push(term);
  }
  return out.slice(0, 25);
}
