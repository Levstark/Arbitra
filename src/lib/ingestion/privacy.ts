import { normaliseHeader } from "./text";

/**
 * Privacy: strip buyer personal data BEFORE anything is normalised or sent anywhere.
 *
 * Seller Hub order reports contain buyer names, usernames, emails, phone numbers and
 * delivery addresses. Arbitra doesn't need any of it, so these columns are removed
 * on the user's device and never reach the server or the database. Free-text notes,
 * tracking numbers and payment references are removed too (unneeded, may identify people).
 */

const PII_HEADER_PATTERNS: RegExp[] = [
  /^buyer\b/, // buyer username, buyer name, buyer email, buyer address…, buyer note
  /^(post|ship|deliver(y)?|send) to\b/, // post to name / phone / address / city / postcode / country
  /\b(e ?mail|email address)\b/,
  /\b(phone|telephone|mobile|tel)\b/,
  /\baddress\b/,
  /\b(post ?code|zip( code)?|postal code)\b/,
  /\b(full name|first name|last name|surname|recipient|customer name|contact name)\b/,
  /^name$/,
  /^(username|user id|ebay user id)$/,
  /\b(tracking (number|no|id)|paypal transaction id|global shipping reference id|click and collect reference( number)?)\b/,
  /\b(note|notes|message|comments?)\b/, // free text (buyer note, my item note)
  /^feedback (left|received)$/,
  /^tax (city|state|zip|country|county)$/,
];

/** Columns that look like PII by name but are needed and safe. */
const ALLOWED_HEADERS = new Set(["notes"]); // our own Product Research / supplier templates use "notes" for the user's notes

export function isPiiHeader(header: string, opts: { allowNotes?: boolean } = {}): boolean {
  const h = normaliseHeader(header);
  if (!h) return false;
  if (opts.allowNotes && ALLOWED_HEADERS.has(h)) return false;
  return PII_HEADER_PATTERNS.some((re) => re.test(h));
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
/** Phone numbers start with + or 0 (item numbers, order numbers and ids don't). */
function looksLikePhone(v: string): boolean {
  const t = v.trim();
  if (!/^(\+|0)/.test(t) || /[a-z]/i.test(t)) return false;
  const digits = t.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 && /^[+\d\s().-]+$/.test(t);
}
const UK_POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;

/** True when a column's values look like personal data (emails / phones / postcodes) in most rows. */
export function looksLikePiiValues(values: string[]): boolean {
  const filled = values.filter((v) => v && v.trim());
  if (filled.length < 2) return false;
  const hits = filled.filter((v) => EMAIL.test(v) || looksLikePhone(v) || (UK_POSTCODE.test(v) && v.trim().length <= 9));
  return hits.length / filled.length >= 0.5;
}

export interface PrivacyResult {
  header: string[];
  rows: string[][];
  removed: string[];
}

/**
 * Remove PII columns from a table (header + data rows). Values are dropped — not masked —
 * so nothing personal remains in memory for later steps.
 */
export function stripPii(header: string[], rows: string[][], opts: { allowNotes?: boolean } = {}): PrivacyResult {
  const keep: number[] = [];
  const removed: string[] = [];
  header.forEach((h, i) => {
    const values = rows.map((r) => r[i] ?? "");
    if (isPiiHeader(h, opts) || looksLikePiiValues(values)) removed.push(h || `column ${i + 1}`);
    else keep.push(i);
  });
  return { header: keep.map((i) => header[i]), rows: rows.map((r) => keep.map((i) => r[i] ?? "")), removed };
}

/** Redact stray emails/phone numbers inside free text we do keep (e.g. a title someone typed an email into). */
export function redactText(s: string): string {
  // Phone numbers start with + or 0 (like looksLikePhone) — item numbers, barcodes and prices are left alone.
  return s.replace(new RegExp(EMAIL.source, "gi"), "[removed]").replace(/(?<![\w.])(?:\+|0)\d[\d\s().-]{8,}\d/g, (m) => {
    const digits = m.replace(/\D/g, "").length;
    return digits >= 10 && digits <= 15 ? "[removed]" : m;
  });
}
