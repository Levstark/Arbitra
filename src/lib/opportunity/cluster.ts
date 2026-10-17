import { identifyMatch, type IdentityMatch, type IdentitySubject } from "@/lib/market/identity";
import { FLUFF, STOPWORDS, normalizeGtin } from "@/lib/domain/text";

/**
 * Identity clustering with blocking (pure).
 *
 * Groups items that are the SAME product: first by an exact identity key (product id, ASIN, GTIN,
 * brand + model, eBay item id), then by Arbitra's identity matcher (EXACT / STRONG only, never a
 * variant, pack-size conflict or accessory). To stay fast on thousands of captured rows, the
 * matcher only runs against clusters that share at least two significant title tokens (or an
 * identifier) with the item — every EXACT/STRONG pair does, so nothing is lost, only skipped work.
 * Clusters keep the order they were created in, so the earliest item (e.g. your own product)
 * stays the representative's anchor.
 */

export interface ClusterView {
  subject: IdentitySubject;
  /** Exact identity keys: two items sharing one ARE the same product. */
  keys?: string[];
}

export interface Cluster<T> {
  items: T[];
  rep: IdentitySubject;
  keys: Set<string>;
}

const tokenRe = /[a-z0-9]+(?:[.,][0-9]+)?/g;

/** Significant tokens of a subject: title words (no stop words / marketing fluff) plus identifiers. */
export function identityTokens(s: IdentitySubject): string[] {
  const words = (`${s.title} ${s.brand ?? ""}`.toLowerCase().match(tokenRe) ?? []).filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !FLUFF.has(w));
  const ids = [s.model, s.mpn].filter((v): v is string => Boolean(v && v.trim())).map((v) => `id:${v.toLowerCase().replace(/[^a-z0-9]/g, "")}`);
  const gtin = normalizeGtin(s.gtin ?? null);
  if (gtin) ids.push(`gtin:${gtin}`);
  return [...new Set([...words, ...ids])];
}

const titleLen = (s: IdentitySubject) => (s.title.trim() ? s.title.trim().split(/\s+/).length : 0);

export const sameProduct = (m: IdentityMatch) => (m.matchClass === "EXACT" || m.matchClass === "STRONG") && !m.variationConflict && !m.isAccessory;

const FOR_PART = /\b(for|compatible with|fits|replacement|spare)\b/i;

/**
 * Are two OBSERVED items the same product? The matcher compares a product (source) with a listing
 * (candidate), so its accessory check is one-way ("1m Cable" in one title reads as an accessory).
 * Between peers either direction may agree — but never across a variant / pack / size conflict,
 * and never when only one title is "for / compatible with / replacement" something.
 */
export function samePeer(a: IdentitySubject, b: IdentitySubject): boolean {
  if (FOR_PART.test(a.title) !== FOR_PART.test(b.title)) return false;
  const ab = identifyMatch(a, b);
  if (ab.variationConflict) return false;
  if (sameProduct(ab)) return true;
  const ba = identifyMatch(b, a);
  return !ba.variationConflict && sameProduct(ba);
}

export function clusterByIdentity<T>(
  items: T[],
  view: (item: T) => ClusterView,
  opts: {
    /** Extra veto: may this item join this cluster? (e.g. two of your own products never merge) */
    canJoin?: (item: T, cluster: Cluster<T>) => boolean;
    /** Token overlap needed before the matcher runs (default 2). */
    minSharedTokens?: number;
  } = {},
): Cluster<T>[] {
  const clusters: Cluster<T>[] = [];
  const byKey = new Map<string, number>();
  const byToken = new Map<string, Set<number>>();
  const minShared = opts.minSharedTokens ?? 2;

  for (const item of items) {
    const v = view(item);
    const keys = (v.keys ?? []).filter(Boolean);
    const tokens = identityTokens(v.subject);
    const allowed = (idx: number) => !opts.canJoin || opts.canJoin(item, clusters[idx]);

    let target: number | undefined;
    for (const k of keys) {
      const idx = byKey.get(k);
      if (idx !== undefined && allowed(idx)) {
        target = idx;
        break;
      }
    }
    if (target === undefined) {
      const shared = new Map<number, number>();
      for (const t of tokens) {
        const weight = t.startsWith("id:") || t.startsWith("gtin:") ? minShared : 1;
        for (const idx of byToken.get(t) ?? []) shared.set(idx, (shared.get(idx) ?? 0) + weight);
      }
      const candidates = [...shared.entries()].filter(([, n]) => n >= minShared).map(([idx]) => idx).sort((a, b) => a - b);
      target = candidates.find((idx) => allowed(idx) && samePeer(clusters[idx].rep, v.subject));
    }
    if (target === undefined) {
      clusters.push({ items: [], rep: v.subject, keys: new Set() });
      target = clusters.length - 1;
    }
    const c = clusters[target];
    c.items.push(item);
    if (titleLen(v.subject) > titleLen(c.rep)) c.rep = { ...v.subject, brand: v.subject.brand ?? c.rep.brand, model: v.subject.model ?? c.rep.model, gtin: v.subject.gtin ?? c.rep.gtin };
    for (const k of keys) {
      c.keys.add(k);
      if (!byKey.has(k)) byKey.set(k, target);
    }
    for (const t of tokens) {
      const set = byToken.get(t) ?? new Set<number>();
      set.add(target);
      byToken.set(t, set);
    }
  }
  return clusters;
}
