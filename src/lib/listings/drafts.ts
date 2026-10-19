import { z } from "zod";
import type { ProductFacts, MarketContext } from "@/lib/intelligence/core";
import type { FeeSettings } from "@/lib/domain/settings";
import { generateListing, scoreTitle, termKey } from "@/lib/intelligence/listing-studio";
import { calculateFees, calculateProfit } from "@/lib/domain/profit";

const amount = z.number().finite().min(0).max(100_000).nullable();
export const draftEditSchema = z.object({
  sku: z.string().max(100).default(""), quantity: z.number().int().min(0).max(100000).nullable().default(null),
  handlingDays: z.number().int().min(0).max(60).nullable().default(null), notes: z.string().max(4000).default(""),
  title: z.string().max(120), description: z.string().max(12000),
  itemSpecifics: z.record(z.string().max(80), z.string().max(500)).refine((x) => Object.keys(x).length <= 60),
  category: z.string().max(200), condition: z.string().max(100),
  salePrice: amount, supplierPrice: amount, supplierShipping: amount, shippingCost: amount,
  postageCharged: amount, otherCosts: amount,
  imageRights: z.enum(["unconfirmed", "owned_or_licensed", "no_images"]),
  imageUrls: z.array(z.url().max(2000).refine((u) => /^https?:\/\//i.test(u))).max(12),
  // Checkpoint H — older drafts parse with these defaults
  keywords: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  shippingService: z.string().max(120).default(""),
  returnsPolicy: z.string().max(300).default(""),
}).strict();
export type DraftEdit = z.infer<typeof draftEditSchema>;
export interface DraftSource {
  productId: string | null; url: string; reference: string; supplier: string;
  provenance: string; observedAt: string | null; facts: ProductFacts;
  supplierPrice: number | null; supplierShipping: number | null;
  stock: string | null; currency: string; market: MarketContext | null;
  imageUrl: string | null; isDemo: boolean;
  suggestedPrice?: number | null; priceBasis?: string;
}
export interface ListingDraftRecord {
  id: string; source: DraftSource; edit: DraftEdit;
  status: "draft" | "approved"; updatedAt: string;
  revision: number;
}

export function factualDraftDescription(source: DraftSource): string {
  const f = source.facts;
  const facts = [f.title, ...f.features, ...Object.entries({ ...f.specs, Brand: f.brand, Model: f.model, GTIN: f.gtin }).flatMap(([k,v]) => v ? [`${k}: ${v}`] : [])].filter(Boolean);
  if (source.provenance === "unavailable") return "";
  const missing = [["Brand", f.brand], ["Model", f.model], ["GTIN", f.gtin], ["Product features", f.features.length ? "known" : null]].filter(([,v]) => !v).map(([k]) => k);
  return `KNOWN FACTS\n${source.provenance === "user" ? "No independently captured facts." : facts.join("\n")}\n\nUSER-SUPPLIED DETAILS\n${source.provenance === "user" ? facts.join("\n") : "Seller condition, quantity and handling time require confirmation."}\n\nUNAVAILABLE DETAILS\n${missing.join(", ") || "No missing core product attributes recorded."}`;
}
export function sourceGaps(source: DraftSource): string[] {
  return [...(source.provenance === "unavailable" || !source.facts.title.trim() ? ["Product title and details"] : []), ...(source.supplierPrice === null ? ["Source price"] : [])];
}
/**
 * A new draft. Cost assumptions come only from the user's own saved settings (postage per order,
 * other costs per order); anything not set stays empty so profit remains UNAVAILABLE until confirmed.
 */
export function createDraft(source: DraftSource, defaults: { postageCostPerOrder?: number | null; otherCostsPerOrder?: number | null } = {}): DraftEdit {
  const known = source.provenance !== "unavailable";
  const generated = known ? generateListing(source.facts, source.market) : null;
  return {
    sku: source.reference.slice(0, 100), quantity: null, handlingDays: null, notes: "",
    title: generated?.titles.balanced.text ?? "", description: factualDraftDescription(source),
    itemSpecifics: Object.fromEntries((generated?.itemSpecifics ?? []).flatMap((s) => s.value === null ? [] : [[s.name, s.value]])),
    category: source.facts.category ?? "", condition: "", salePrice: source.suggestedPrice ?? generated?.pricing.recommendedPrice ?? null,
    supplierPrice: source.supplierPrice, supplierShipping: source.supplierShipping,
    shippingCost: defaults.postageCostPerOrder ?? null, postageCharged: null, otherCosts: defaults.otherCostsPerOrder ?? null,
    imageRights: "unconfirmed", imageUrls: [],
    keywords: [], shippingService: "", returnsPolicy: "",
  };
}

export function assessDraft(source: DraftSource, edit: DraftEdit, fees: FeeSettings) {
  const title = scoreTitle(edit.title, source.facts, source.market);
  const warnings: string[] = [];
  const blocks: string[] = [];
  if (!edit.title.trim() || edit.title.length > 80) blocks.push("A title of 1–80 characters is required.");
  if (/\[[^\]]+\]/.test(edit.description)) blocks.push("Replace description placeholders with confirmed details before approval.");
  if (!edit.description.trim()) blocks.push("Add a factual description.");
  if (!edit.category.trim()) blocks.push("Confirm the eBay category.");
  if (!edit.condition.trim()) blocks.push("Confirm the item's condition.");
  if (!edit.quantity) blocks.push("Confirm a quantity of at least one available item.");
  if (edit.handlingDays === null) blocks.push("Confirm handling time in days.");
  if (edit.salePrice === null || edit.salePrice <= 0) blocks.push("Enter a selling price greater than zero.");
  if (source.provenance === "unavailable") blocks.push("Capture or import product facts before approval.");
  if (source.isDemo) blocks.push("Sample products cannot be approved or exported as real listings.");
  if (edit.imageUrls.length && edit.imageRights !== "owned_or_licensed") blocks.push("Confirm permission to reuse every image.");
  if (edit.imageRights === "unconfirmed") warnings.push("Supplier image rights are unclear; images have not been copied into this draft.");
  if (!source.facts.brand) warnings.push("Brand is uncertain; do not invent one.");
  if (!source.facts.model) warnings.push("Model is uncertain; verify it before adding it.");
  if (source.stock === "out_of_stock") blocks.push("Supplier is out of stock. Verify availability before approval.");
  else if (!source.stock || source.stock === "unknown") warnings.push("Supplier availability is unknown.");
  if (source.observedAt && Date.now() - Date.parse(source.observedAt) > 7 * 86400000) warnings.push("Source facts are older than seven days; recheck price and stock.");
  if (!edit.shippingService.trim()) warnings.push("Postage service not set — buyers see it on the listing.");
  if (!edit.returnsPolicy.trim()) warnings.push("Returns policy not set.");
  const own = `${source.facts.title} ${source.facts.brand ?? ""} ${source.facts.model ?? ""} ${source.facts.mpn ?? ""} ${source.facts.gtin ?? ""} ${source.facts.colour ?? ""} ${source.facts.size ?? ""} ${source.facts.material ?? ""} ${source.facts.features.join(" ")} ${Object.values(source.facts.specs).join(" ")}`.toLowerCase();
  const claims = /\b(genuine|authentic|guaranteed|waterproof|certified|medical[- ]grade|bestseller|best[- ]selling)\b/gi;
  const unsupported = [...(`${edit.title} ${edit.description}`).matchAll(claims)].map((m) => m[0]).filter((v) => !own.includes(v.toLowerCase()));
  if (unsupported.length) blocks.push(`Unsupported claims: ${[...new Set(unsupported)].join(", ")}.`);
  const measurements = [...(`${edit.title} ${edit.description}`).matchAll(/\b\d+(?:\.\d+)?\s*(?:cm|mm|inch|kg|ml|mah|gb|tb|watt|litre|liter)\b/gi)].map((m) => m[0].toLowerCase().replace(/\s+/g, ""));
  if (measurements.some((v) => !own.replace(/\s+/g, "").includes(v))) blocks.push("A measurement in the draft is not supported by the source facts.");
  const allowed = new Set(own.split(/\s+/).map(termKey));
  const unsupportedSpecifics = Object.entries(edit.itemSpecifics).filter(([, v]) => v.trim() && !own.includes(v.toLowerCase()) && v.split(/\s+/).some((w) => !allowed.has(termKey(w))));
  if (unsupportedSpecifics.length) blocks.push(`Unverified item specifics: ${unsupportedSpecifics.map(([k]) => k).join(", ")}. Update the product evidence first.`);
  const costsKnown = [edit.salePrice, edit.supplierPrice, edit.supplierShipping, edit.shippingCost, edit.postageCharged, edit.otherCosts].every((x) => x !== null);
  const profit = costsKnown ? calculateProfit({ salePrice: edit.salePrice!, supplierPrice: edit.supplierPrice!, supplierShipping: edit.supplierShipping!, shippingCost: edit.shippingCost!, postageCharged: edit.postageCharged!, otherCosts: edit.otherCosts!, fees }) : null;
  if (!costsKnown) warnings.push("Profit is UNAVAILABLE until all cost assumptions are entered (enter 0 only when genuinely zero).");
  // The same estimate the product page shows: known prices and fees, with any cost you haven't
  // entered left out and NAMED — shown as an estimate, never exported as a confirmed profit.
  const estimateInputs = edit.salePrice !== null && edit.supplierPrice !== null && edit.supplierShipping !== null;
  const excluded = [edit.shippingCost === null ? "your postage" : null, edit.otherCosts === null ? "other costs" : null, edit.postageCharged === null ? "postage charged (assumed free)" : null].filter((x): x is string => Boolean(x));
  const estimate = !costsKnown && estimateInputs ? { ...calculateProfit({ salePrice: edit.salePrice!, supplierPrice: edit.supplierPrice!, supplierShipping: edit.supplierShipping!, shippingCost: edit.shippingCost ?? 0, postageCharged: edit.postageCharged ?? 0, otherCosts: edit.otherCosts ?? 0, fees }), excludes: excluded } : null;
  if (profit && profit.profit <= 0) warnings.push("Estimated profit is zero or negative.");
  const required = [edit.title.trim() && edit.title.length <= 80, edit.description.trim(), edit.category.trim(), edit.condition.trim(), edit.salePrice !== null && edit.salePrice > 0, source.provenance !== "unavailable"];
  // fees are on the total the buyer pays; with postage charged not yet entered they assume free postage (labelled in the UI)
  const feeEstimate = edit.salePrice !== null ? calculateFees(edit.salePrice + (edit.postageCharged ?? 0), fees) : null;
  const missing = sourceGaps(source);
  return { readiness: missing.length ? "RESEARCH REQUIRED" : blocks.length ? "NEEDS REVIEW" : "READY", missing, feeEstimate, feeAssumesFreePostage: edit.postageCharged === null, estimate, blocks: [...new Set(blocks)], warnings: [...new Set(warnings)], profit, titleScore: title, completeness: Math.round(required.filter(Boolean).length / required.length * 100) };
}

/** CSV is a portable draft worksheet, not an undocumented marketplace-upload template. */
export function draftCsv(rows: ListingDraftRecord[], fees: FeeSettings): string {
  const cell = (v: unknown) => {
    let text = v === null || v === undefined ? "" : String(v);
    // Neutralise spreadsheet formula injection even in edited titles, URLs and specifics.
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const header = ["SKU", "Title", "Description", "Category", "Condition", "Currency", "Price", "Supplier price", "Supplier postage", "Fulfilment cost", "Buyer postage", "Other costs", "Estimated fees", "Estimated profit", "Estimated margin %", "Item specifics", "Permitted image URLs", "Source URL", "Source provenance", "Observed at", "Stock", "Status", "Warnings", "Quantity", "Handling days", "Notes", "Revision", "Keywords", "Postage service", "Returns policy"];
  const data = rows.map((r) => {
    const a = assessDraft(r.source, r.edit, fees);
    return [r.edit.sku, r.edit.title, r.edit.description, r.edit.category, r.edit.condition, r.source.currency, r.edit.salePrice, r.edit.supplierPrice, r.edit.supplierShipping, r.edit.shippingCost, r.edit.postageCharged, r.edit.otherCosts, a.feeEstimate?.total, a.profit?.profit, a.profit?.marginPct, JSON.stringify(r.edit.itemSpecifics), r.edit.imageRights === "owned_or_licensed" ? r.edit.imageUrls.join(" | ") : "", r.source.url, `${r.source.provenance}; draft edits/price/costs: USER SUPPLIED`, r.source.observedAt, r.source.stock, r.status, [...a.blocks, ...a.warnings].join(" | "), r.edit.quantity, r.edit.handlingDays, r.edit.notes, r.revision, r.edit.keywords.join(" | "), r.edit.shippingService, r.edit.returnsPolicy];
  });
  return [header, ...data].map((r) => r.map(cell).join(",")).join("\r\n");
}
