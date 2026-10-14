/**
 * Text and value parsing for imports. Pure, dependency-free, browser + server safe.
 * Missing or unparseable values become `null` — never 0.
 */

// ---------------------------------------------------------------------------
// Delimited text (CSV / TSV / semicolon)
// ---------------------------------------------------------------------------

export function sniffDelimiter(text: string): "," | ";" | "\t" {
  const sample = text.split(/\r?\n/).slice(0, 20).join("\n");
  const count = (ch: string) => {
    let n = 0;
    let q = false;
    for (const c of sample) {
      if (c === '"') q = !q;
      else if (!q && c === ch) n++;
    }
    return n;
  };
  const tabs = count("\t");
  const commas = count(",");
  const semis = count(";");
  if (tabs > commas && tabs >= semis) return "\t";
  if (semis > commas) return ";";
  return ",";
}

/** RFC 4180-style parser (quotes, escaped quotes, CRLF, BOM). Blank lines are dropped. */
export function parseDelimited(input: string, delimiter?: "," | ";" | "\t"): string[][] {
  const text = input.replace(/^﻿/, "");
  const d = delimiter ?? sniffDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"' && field.trim() === "") {
      inQuotes = true;
      field = "";
    } else if (c === d) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

export function normaliseHeader(h: string): string {
  return h
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const EMPTY = /^(|-|—|–|n\/?a|na|null|none|unknown|\?)$/i;

export function isBlank(v: string | null | undefined): boolean {
  return v === null || v === undefined || EMPTY.test(v.trim());
}

const CURRENCY_SYMBOLS: Array<[RegExp, string]> = [
  [/£|\bGBP\b/i, "GBP"],
  [/€|\bEUR\b/i, "EUR"],
  [/\bAU\$|\bAUD\b/i, "AUD"],
  [/\bC\$|\bCA\$|\bCAD\b/i, "CAD"],
  [/\$|\bUSD\b|\bUS\$/i, "USD"],
];

export function currencyOf(v: string | null | undefined): string | null {
  if (!v) return null;
  for (const [re, code] of CURRENCY_SYMBOLS) if (re.test(v)) return code;
  return null;
}

/** Parse a number like "1,234.56", "£12.99", "12,99 €" (decimal comma), "(3.50)" (negative). */
export function parseNumber(v: string | number | null | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v === null || v === undefined || isBlank(v)) return null;
  let s = String(v).trim();
  // eBay and spreadsheets abbreviate counts: "2.3K" = 2,300, "1.2M" = 1,200,000 (never read as 2.3)
  const abbreviated = s.match(/^([£$€]?\s*[\d.,]+)\s*([kKmM])\+?$/);
  if (abbreviated) {
    const base = parseNumber(abbreviated[1]);
    return base === null ? null : Math.round(base * (/[kK]/.test(abbreviated[2]) ? 1_000 : 1_000_000));
  }
  const negative = /^\(.*\)$/.test(s) || /^[^\d]*-/.test(s) || /\d\s*-\s*$/.test(s);
  s = s.replace(/[()]/g, "").replace(/[^\d.,\-]/g, "").replace(/^-+|-+$/g, "");
  if (!s || !/\d/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // the later separator is the decimal one
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma > -1) {
    const decimals = s.length - lastComma - 1;
    s = decimals === 3 && s.split(",").length >= 2 ? s.replace(/,/g, "") : s.replace(/,/g, ".");
  }
  if ((s.match(/\./g) ?? []).length > 1) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

export function parseIntSafe(v: string | number | null | undefined): number | null {
  const n = parseNumber(v);
  return n === null ? null : Math.round(n);
}

/** "45%", "45", "45.5 %" → 45.5. (Values are taken as percentages as written.) */
export function parsePercent(v: string | number | null | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v === null || v === undefined || isBlank(v)) return null;
  return parseNumber(String(v).replace("%", ""));
}

export function parseBool(v: string | null | undefined): boolean | null {
  if (v === null || v === undefined || isBlank(v)) return null;
  const s = v.trim().toLowerCase();
  if (["yes", "y", "true", "1"].includes(s)) return true;
  if (["no", "n", "false", "0"].includes(s)) return false;
  return null;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

const year4 = (y: number) => (y < 100 ? 2000 + y : y);

function iso(y: number, m: number, d: number, hh = 0, mm = 0, ss = 0): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2200) return null;
  const t = Date.UTC(y, m - 1, d, hh, mm, ss);
  const dt = new Date(t);
  if (dt.getUTCDate() !== d) return null; // e.g. 31 Feb
  return dt.toISOString();
}

/**
 * Parse report dates: ISO, UK dd/mm/yyyy, "5 Oct 2026", "05-Oct-26", "Oct-05-26 10:15:07 PDT",
 * "Oct 5, 2026" and Excel serial numbers. Ambiguous numeric dates are read UK-style (day first).
 * Returns an ISO timestamp (UTC) or null.
 */
export function parseDate(v: string | number | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return excelSerialToIso(v);
  const s = v.trim();
  if (isBlank(s)) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/))) {
    if (s.length > 10 && /[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
      const t = Date.parse(s);
      return Number.isFinite(t) ? new Date(t).toISOString() : null;
    }
    return iso(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/))) {
    return iso(year4(+m[3]), +m[2], +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  if ((m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-,]+(\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/))) {
    const mo = MONTHS[m[2].slice(0, 4).toLowerCase()] ?? MONTHS[m[2].slice(0, 3).toLowerCase()];
    return mo ? iso(year4(+m[3]), mo, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) : null;
  }
  if ((m = s.match(/^([A-Za-z]{3,9})[\s-](\d{1,2})(?:,|-|\s)+(\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/))) {
    const mo = MONTHS[m[1].slice(0, 4).toLowerCase()] ?? MONTHS[m[1].slice(0, 3).toLowerCase()];
    return mo ? iso(year4(+m[3]), mo, +m[2], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) : null;
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToIso(Number(s));
  return null;
}

/** Excel serial date (1900 system; 1904 when flagged) → ISO. */
export function excelSerialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const ms = Math.round(serial * 86_400_000);
  const t = epoch + ms;
  const y = new Date(t).getUTCFullYear();
  return y < 1990 || y > 2200 ? null : new Date(t).toISOString();
}

export function dayKey(isoTs: string): string {
  return isoTs.slice(0, 10);
}

// ---------------------------------------------------------------------------
// Hashing (dedupe keys — not cryptographic, never used for secrets)
// ---------------------------------------------------------------------------

/** Two independent 32-bit FNV-1a lanes → 16 hex chars. Fast and deterministic in browser and server. */
function fnvLanes(get: (i: number) => number, length: number): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < length; i++) {
    const c = get(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ ((c * 31 + i) & 0xffff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export function fnv1a64(input: string): string {
  return fnvLanes((i) => input.charCodeAt(i), input.length);
}

export function dedupeKey(kind: string, parts: Array<string | number | null | undefined>): string {
  return `${kind}:${fnv1a64(parts.map((p) => (p === null || p === undefined ? "" : String(p).trim().toLowerCase())).join("|"))}`;
}

export function hashBytes(bytes: Uint8Array): string {
  return fnvLanes((i) => bytes[i], bytes.length);
}

export function cleanText(v: string | null | undefined, max = 500): string | null {
  if (v === null || v === undefined) return null;
  const s = v.replace(/\s+/g, " ").trim();
  if (!s || isBlank(s)) return null;
  return s.length > max ? s.slice(0, max) : s;
}
