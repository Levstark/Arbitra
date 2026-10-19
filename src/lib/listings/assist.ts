import { generateListing, termKey } from "@/lib/intelligence/listing-studio";
import type { DraftEdit, DraftSource } from "./drafts";

/**
 * LISTING ASSISTANT — the GENERATE / REGENERATE TITLE / IMPROVE DESCRIPTION / FILL ITEM SPECIFICS
 * actions of the listing system. Pure and free: every word comes from the product's own captured
 * or imported facts, competitor-title vocabulary the facts support, and what the seller typed.
 * Nothing is invented (no specs, claims, measurements or condition), nothing is fetched and no
 * paid AI is called. Unknown seller details are returned as "to confirm", never as placeholders.
 */

/** eBay UK item conditions (the condition is always the seller's own choice — never pre-filled). */
export const EBAY_CONDITIONS = ["New", "New other (see details)", "New with defects", "Manufacturer refurbished", "Seller refurbished", "Used", "For parts or not working"] as const;

export interface TitleChoice {
  title: string;
  style: string;
  rationale: string;
  score: number | null;
  /** 1-based position in the option list and how many distinct options exist. */
  position: number;
  of: number;
}

const generated = (source: DraftSource) => (source.provenance === "unavailable" || !source.facts.title.trim() ? null : generateListing(source.facts, source.market));

/** The next distinct title option after the current one (cycles). Null when the facts can't make one. */
export function regenerateTitle(source: DraftSource, current: string): TitleChoice | null {
  const g = generated(source);
  if (!g) return null;
  const seen = new Set<string>();
  const options = [g.titles.balanced, g.titles.searchFocused, g.titles.conversionFocused, ...g.titles.alternates].filter((o) => {
    const k = o.text.trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!options.length) return null;
  const at = options.findIndex((o) => o.text.trim().toLowerCase() === current.trim().toLowerCase());
  const i = at < 0 ? 0 : (at + 1) % options.length;
  const o = options[i];
  return { title: o.text, style: o.style, rationale: o.rationale, score: o.score.score, position: i + 1, of: options.length };
}

export interface ImprovedDescription {
  description: string;
  /** Seller details not yet entered — left out of the description rather than guessed. */
  toConfirm: string[];
  /** False when the facts can't support a description (the current text is returned unchanged). */
  changed: boolean;
}

/**
 * A buyer-facing description built from the facts (overview, key features, specifications, box
 * contents, care) plus the seller's own condition, dispatch, postage and returns when entered.
 */
export function improveDescription(source: DraftSource, edit: DraftEdit): ImprovedDescription {
  const g = generated(source);
  const toConfirm = [
    !edit.condition.trim() ? "Condition" : null,
    edit.handlingDays === null ? "Dispatch time" : null,
    !edit.shippingService.trim() ? "Postage service" : null,
    !edit.returnsPolicy.trim() ? "Returns policy" : null,
  ].filter((x): x is string => Boolean(x));
  if (!g) return { description: edit.description, toConfirm, changed: false };
  const sections = g.description.sections.filter((s) => s.heading !== "Postage and returns" && !s.body.includes("["));
  if (!sections.length) return { description: edit.description, toConfirm, changed: false };
  const seller = [
    edit.condition.trim() ? `Condition: ${edit.condition.trim()}` : null,
    edit.handlingDays !== null ? `Dispatch: within ${edit.handlingDays} working day${edit.handlingDays === 1 ? "" : "s"} of cleared payment` : null,
    edit.shippingService.trim() ? `Postage: ${edit.shippingService.trim()}${edit.postageCharged === 0 ? " (free postage)" : ""}` : edit.postageCharged === 0 ? "Postage: free" : null,
    edit.returnsPolicy.trim() ? `Returns: ${edit.returnsPolicy.trim()}` : null,
  ].filter((x): x is string => Boolean(x));
  const blocks = sections.map((s) => `${s.heading.toUpperCase()}\n${s.body}`);
  if (seller.length) blocks.push(`POSTAGE & RETURNS\n${seller.join("\n")}`);
  return { description: blocks.join("\n\n").slice(0, 12000), toConfirm, changed: true };
}

export interface FilledSpecifics {
  itemSpecifics: Record<string, string>;
  /** Names added from the product facts. Existing values are never overwritten. */
  added: string[];
  /** Specifics this category usually needs that the facts don't state (left blank). */
  stillMissing: string[];
}

/** Add every item specific the product facts state; keep the seller's values; list what's still missing. */
export function fillItemSpecifics(source: DraftSource, edit: DraftEdit): FilledSpecifics {
  const out = { ...edit.itemSpecifics };
  const added: string[] = [];
  // a specific with a value is the seller's and is never overwritten; a blank one may be filled
  const have = new Set(Object.entries(out).filter(([, v]) => v.trim()).map(([k]) => k.trim().toLowerCase()));
  const put = (name: string, value: string | null | undefined) => {
    const v = (value ?? "").trim();
    if (!v || have.has(name.toLowerCase())) return;
    const existing = Object.keys(out).find((k) => k.trim().toLowerCase() === name.toLowerCase());
    if (!existing && Object.keys(out).length >= 60) return;
    out[existing ?? name] = v.slice(0, 500);
    have.add(name.toLowerCase());
    added.push(existing ?? name);
  };
  const g = generated(source);
  for (const s of g?.itemSpecifics ?? []) put(s.name, s.value);
  if (source.provenance !== "unavailable") {
    const f = source.facts;
    put("Brand", f.brand);
    put("Model", f.model);
    put("MPN", f.mpn);
    put("EAN", f.gtin);
    put("Colour", f.colour);
    put("Size", f.size);
    put("Material", f.material);
  }
  const stillMissing = (g?.itemSpecifics ?? []).filter((s) => s.value === null && !have.has(s.name.toLowerCase())).map((s) => s.name);
  return { itemSpecifics: out, added, stillMissing };
}

export interface KeywordSuggestion {
  term: string;
  basis: "competitor titles + your facts" | "your facts";
}

/** Search keywords the product facts support — competitor-title terms only when the facts back them. */
export function suggestKeywords(source: DraftSource, limit = 15): KeywordSuggestion[] {
  const g = generated(source);
  if (!g) return [];
  const out: KeywordSuggestion[] = [];
  const seen = new Set<string>();
  const add = (term: string | null | undefined, basis: KeywordSuggestion["basis"]) => {
    const t = (term ?? "").trim().toLowerCase();
    const k = termKey(t);
    if (!t || t.length < 2 || seen.has(k) || out.length >= limit) return;
    seen.add(k);
    out.push({ term: t, basis });
  };
  for (const m of g.marketTerms) if (m.supported) add(m.term, "competitor titles + your facts");
  const f = source.facts;
  for (const v of [f.brand, f.model, g.productType, f.colour, f.size, f.material, f.mpn]) add(v, "your facts");
  return out;
}

/** Category suggestions from the facts (the seller confirms the real eBay category). */
export function categorySuggestions(source: DraftSource): string[] {
  const g = generated(source);
  return [...new Set([source.facts.category, g?.category.id !== "generic" ? g?.category.label : null].filter((x): x is string => Boolean(x && x.trim())))];
}
