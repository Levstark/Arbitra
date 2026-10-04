/** Text normalisation helpers used by the matcher and query builder. */

export const STOPWORDS = new Set([
  "a", "an", "and", "the", "of", "for", "with", "to", "in", "on", "by", "at", "or", "from", "into", "as",
  "is", "it", "its", "this", "that", "your", "our", "you", "all", "any", "per", "via", "&", "+", "-",
]);

/** Marketing words that carry no product identity. */
export const FLUFF = new Set([
  "new", "brand", "latest", "upgraded", "upgrade", "updated", "improved", "premium", "quality", "high", "best",
  "top", "great", "perfect", "ideal", "gift", "gifts", "present", "uk", "seller", "fast", "free", "delivery",
  "postage", "p&p", "dispatch", "genuine", "original", "official", "authentic", "hot", "sale", "deal", "offer",
  "cheap", "bargain", "luxury", "professional", "amazing", "stylish", "modern",
  "elegant", "beautiful", "cute", "fashion", "fashionable", "durable", "portable", "lightweight", "easy",
  "use", "home", "office", "men", "women", "mens", "womens", "kids", "adults", "unisex", "boys", "girls",
  "2023", "2024", "2025", "2026", "2027", "model", "type", "style", "design", "item",
  "items", "product", "products", "stock", "uk-stock", "christmas", "birthday", "xmas",
]);

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip accents
    .replace(/[®™©]/g, " ")
    .replace(/[“”″]/g, '"')
    .replace(/[‘’′]/g, "'")
    .replace(/&/g, " and ")
    // keep decimals (12.5) and dimension separators (30x40) but split everything else
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/[^a-z0-9."'\s/-]+/g, " ")
    .replace(/(?<!\d)\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Very small stemmer — good enough to treat "clocks"/"clock", "batteries"/"battery" as equal. */
export function stem(token: string): string {
  if (token.length <= 3 || /\d/.test(token)) return token;
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith("sses")) return token.slice(0, -2);
  if (/(xes|ches|shes)$/.test(token)) return token.slice(0, -2);
  if (token.endsWith("s") && !token.endsWith("ss") && !token.endsWith("us")) return token.slice(0, -1);
  return token;
}

export function tokenize(input: string): string[] {
  return normalizeText(input)
    .split(/[\s/"']+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter(Boolean);
}

/** Tokens that identify the product (no stopwords / fluff / bare numbers), stemmed. */
export function significantTokens(input: string, extraIgnore: Iterable<string> = []): string[] {
  const ignore = new Set([...extraIgnore].map((t) => stem(t.toLowerCase())));
  const out: string[] = [];
  for (const raw of tokenize(input)) {
    for (const part of raw.split("-")) {
      if (!part || STOPWORDS.has(part) || FLUFF.has(part)) continue;
      if (/^\d+(\.\d+)?$/.test(part)) continue; // bare numbers are handled as specs
      if (part.length < 2) continue;
      const s = stem(part);
      if (ignore.has(s)) continue;
      out.push(s);
    }
  }
  return out;
}

export function uniq<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function normalizeCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return v.length ? v : null;
}

/** Normalise a GTIN/EAN/UPC to digits without leading zeros so UPC-12 == EAN-13 "0…". */
/** True for a GTIN-8/12/13/14 (UPC-E/UPC-A/EAN-13/ISBN-13/GTIN-14) whose mod-10 check digit is valid. */
export function isValidGtin(value: string | null | undefined): boolean {
  const d = (value ?? "").replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(d.length)) return false;
  const digits = d.split("").map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((acc, n, i) => acc + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export function normalizeGtin(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 14) return null;
  const stripped = digits.replace(/^0+/, "");
  return stripped.length ? stripped : null;
}

const NON_BRANDS = new Set(["unbranded", "generic", "does not apply", "n/a", "na", "none", "no brand", "unknown", "other"]);

export function normalizeBrand(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = normalizeText(value).replace(/\s+/g, " ").trim();
  if (!v || NON_BRANDS.has(v)) return null;
  return v;
}

export function isGenericBrand(value: string | null | undefined): boolean {
  if (!value) return true;
  return NON_BRANDS.has(normalizeText(value).trim());
}

export function titleCase(input: string): string {
  return input.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}
