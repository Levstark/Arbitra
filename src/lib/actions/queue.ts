import type { MonitoringSummary } from "@/lib/monitoring/engine";

/**
 * ACTION QUEUE — one list of the marketplace and supplier changes Arbitra's engines say are needed:
 *   PRICE ACTION REQUIRED   → an exact proposed price (your minimum viable price) when your live
 *                             listing is priced below it; otherwise a review with the reason
 *   STOCK ACTION REQUIRED   → set your listing quantity to 0 when the supplier is OUT OF STOCK
 *                             (destructive: needs explicit confirmation), review when LOW STOCK
 *   EXPORT READY            → approved listing drafts waiting to be listed
 *   RESEARCH REFRESH REQUIRED → stale or missing evidence behind a decision
 *
 * Pure: inputs come from the monitoring snapshots, the product case's profit targets, the user's
 * own listing reports and their drafts. Proposals are never invented — no minimum viable price,
 * no price proposal; no own listing, no quantity change. Nothing here claims a marketplace was
 * changed: without an authorised eBay write connection an approved action is applied by the user.
 */

export type ActionKind = "price" | "stock" | "listing" | "research" | "order";
export type ActionState = "open" | "approved" | "dismissed" | "done";
export const ACTION_LABEL: Record<ActionKind, string> = {
  price: "PRICE ACTION REQUIRED",
  stock: "STOCK ACTION REQUIRED",
  listing: "EXPORT READY",
  research: "RESEARCH REFRESH REQUIRED",
  order: "ORDER ACTION REQUIRED",
};

/** An order line from the user's Seller Hub report that has no fulfilment progress yet (or an issue). */
export interface ActionOrderInput {
  saleId: string;
  title: string;
  saleDate: string;
  orderRef: string | null;
  quantity: number;
  state: "new" | "issue";
}

export interface OwnListingState {
  itemId: string;
  sku: string | null;
  price: number | null;
  quantityAvailable: number | null;
  status: string | null;
  observedAt: string;
  currency: string;
}

export interface ActionProductInput {
  productId: string;
  title: string;
  currency: string;
  monitoring: MonitoringSummary | null;
  /** Lowest price meeting your minimum profit and margin (product case). Null = not computable. */
  minViable: number | null;
  breakEven: number | null;
  netProfit: number | null;
  marginPct: number | null;
  /** Costs the profit calculation is missing (e.g. "Your postage cost"). */
  missing: string[];
  ownListing: OwnListingState | null;
}

export interface ActionDraftInput {
  id: string;
  title: string;
  productId: string | null;
  status: "draft" | "approved";
  blocks: string[];
  updatedAt: string;
}

export interface ProposedChange {
  field: "price" | "quantity" | "listing";
  /** Current value on the marketplace (null = unknown / not listed). */
  from: number | string | null;
  /** Proposed value (null = needs your judgement — no number is invented). */
  to: number | string | null;
  basis: string;
}

export interface QueueAction {
  key: string;
  kind: ActionKind;
  label: string;
  productId: string | null;
  draftId: string | null;
  title: string;
  headline: string;
  evidence: string[];
  change: ProposedChange | null;
  /** Removing an item from sale (quantity 0, ending a listing) — needs explicit confirmation. */
  destructive: boolean;
  /** Copy-ready instruction for applying it yourself in Seller Hub. */
  instruction: string;
  /** 1 = most urgent. */
  priority: 1 | 2 | 3;
  state: ActionState;
  decidedAt: string | null;
  href: string;
}

export interface ActionDecision {
  actionKey: string;
  state: Exclude<ActionState, "open">;
  decidedAt: string;
}

const DAY = 86_400_000;
const money = (n: number, currency: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(n);
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "date unknown");
/** Round a price UP to the penny so a proposal never lands below the minimum. */
const ceil2 = (n: number) => Math.ceil(n * 100 - 1e-6) / 100;
/** Stable short fingerprint of a proposal (FNV-1a) — a changed proposal is a new action. */
export function fingerprint(parts: Array<string | number | null | undefined>): string {
  let h = 0x811c9dc5;
  for (const c of parts.map((p) => (p === null || p === undefined ? "∅" : String(p))).join("|")) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function priceAction(p: ActionProductInput): QueueAction | null {
  const flagged = p.monitoring?.actions.includes("PRICE ACTION REQUIRED") ?? false;
  const own = p.ownListing;
  const href = `/products/${p.productId}`;
  const base = { kind: "price" as const, label: ACTION_LABEL.price, productId: p.productId, draftId: null, title: p.title, state: "open" as const, decidedAt: null, href };
  const changes = (p.monitoring?.changes ?? []).filter((c) => c.kind === "SOURCE_PRICE_INCREASE" || c.kind === "MARGIN_DROPPED").map((c) => `${c.detail} (${day(c.at)})`);
  if (own && own.price !== null && p.minViable !== null && own.price < p.minViable - 0.004) {
    const to = ceil2(p.minViable);
    return {
      ...base,
      key: `price:${p.productId}:${fingerprint([own.itemId, own.price, to])}`,
      headline: `Your listing is ${money(own.price, p.currency)} — below your minimum viable price of ${money(to, p.currency)}.`,
      evidence: [
        `Your listing ${own.itemId}: ${money(own.price, own.currency)} (Seller Hub report, ${day(own.observedAt)})`,
        `Minimum viable price ${money(to, p.currency)} meets your minimum profit and margin${p.breakEven !== null ? `; break-even ${money(p.breakEven, p.currency)}` : ""}`,
        ...(p.missing.length ? [`Profit excludes: ${p.missing.join(", ")} — the real minimum is higher`] : []),
        ...changes,
      ],
      change: { field: "price", from: own.price, to, basis: "Minimum viable price (your minimum profit and margin, configured fees and VAT)" },
      destructive: false,
      instruction: `In Seller Hub, revise item ${own.itemId}${own.sku ? ` (SKU ${own.sku})` : ""}: set the price to ${money(to, p.currency)}.`,
      priority: own.price < (p.breakEven ?? -Infinity) ? 1 : 2,
    };
  }
  if (!flagged) return null;
  // flagged by monitoring but no exact proposal is possible — say why, never invent a price
  const why = !own
    ? "No live listing of yours is linked to this product (import your Seller Hub listings report)."
    : own.price === null
      ? "Your listing report doesn't show its price."
      : p.minViable === null
        ? `A minimum viable price can't be calculated${p.missing.length ? ` — missing: ${p.missing.join(", ")}` : ""}.`
        : `Your listing ${money(own.price, p.currency)} is already at or above your minimum viable price ${money(p.minViable, p.currency)}.`;
  const reason = p.netProfit !== null && p.netProfit < 0 ? `Estimated profit is ${money(p.netProfit, p.currency)} per sale.` : p.marginPct !== null ? `Margin ${p.marginPct.toFixed(1)}% is below your minimum or falling.` : "Margin changed.";
  return {
    ...base,
    key: `price:${p.productId}:${fingerprint(["review", own?.itemId, own?.price, p.minViable, p.netProfit, p.monitoring?.latest?.at])}`,
    headline: `${reason} Review the price.`,
    evidence: [why, ...(p.minViable !== null && !own ? [`Price any new listing at or above ${money(ceil2(p.minViable), p.currency)} (minimum viable price).`] : []), ...changes],
    change: own && own.price !== null ? { field: "price", from: own.price, to: null, basis: why } : null,
    destructive: false,
    instruction: own ? `Check item ${own.itemId} in Seller Hub against your costs before changing its price.` : p.minViable !== null ? `Don't list below ${money(ceil2(p.minViable), p.currency)}.` : "Complete the missing costs in Profit Intelligence first.",
    priority: p.netProfit !== null && p.netProfit < 0 ? 1 : 3,
  };
}

function stockAction(p: ActionProductInput, now: Date): QueueAction | null {
  const m = p.monitoring;
  const latest = m?.latest;
  if (!latest) return null;
  const at = latest.availability.at;
  const fresh = at !== null && now.getTime() - Date.parse(at) <= 7 * DAY;
  const stock = fresh ? latest.availability.value : null;
  const own = p.ownListing;
  const href = `/products/${p.productId}`;
  const base = { kind: "stock" as const, label: ACTION_LABEL.stock, productId: p.productId, draftId: null, title: p.title, state: "open" as const, decidedAt: null, href };
  const evidence = `Supplier: ${String(stock ?? "").replaceAll("_", " ")} (${latest.availability.source}, ${day(at)})`;
  if (stock === "OUT_OF_STOCK") {
    if (own && (own.quantityAvailable ?? 0) > 0) {
      return {
        ...base,
        key: `stock:${p.productId}:${fingerprint(["out", own.itemId, own.quantityAvailable, at])}`,
        headline: `Supplier is out of stock but your listing still offers ${own.quantityAvailable}.`,
        evidence: [evidence, `Your listing ${own.itemId}: ${own.quantityAvailable} available (Seller Hub report, ${day(own.observedAt)})`],
        change: { field: "quantity", from: own.quantityAvailable, to: 0, basis: "Supplier out of stock — selling now risks an order you can't fulfil" },
        destructive: true,
        instruction: `In Seller Hub, set the available quantity of item ${own.itemId}${own.sku ? ` (SKU ${own.sku})` : ""} to 0 until the supplier restocks.`,
        priority: 1,
      };
    }
    return {
      ...base,
      key: `stock:${p.productId}:${fingerprint(["out-unlisted", own?.itemId, own?.quantityAvailable, at])}`,
      headline: own ? "Supplier is out of stock; your listing already shows no quantity." : "Supplier is out of stock — don't list this product yet.",
      evidence: [evidence, own ? `Your listing ${own.itemId}: ${own.quantityAvailable ?? "quantity not shown"} (${day(own.observedAt)})` : "No live listing of yours is linked to this product."],
      change: null,
      destructive: false,
      instruction: "Recheck the supplier page before listing or restocking.",
      priority: 2,
    };
  }
  if (stock === "LOW_STOCK") {
    return {
      ...base,
      key: `stock:${p.productId}:${fingerprint(["low", own?.itemId, own?.quantityAvailable, at])}`,
      headline: "Supplier stock is low — check your listed quantity.",
      evidence: [evidence, own ? `Your listing ${own.itemId}: ${own.quantityAvailable ?? "quantity not shown"} available (${day(own.observedAt)})` : "No live listing of yours is linked to this product."],
      // the supplier page shows "low", not a number — the new quantity is your judgement
      change: own ? { field: "quantity", from: own.quantityAvailable, to: null, basis: "Supplier shows low stock without a count" } : null,
      destructive: false,
      instruction: own ? `Check the supplier's remaining stock, then lower item ${own.itemId}'s quantity in Seller Hub if needed.` : "Check the supplier's remaining stock before listing.",
      priority: 2,
    };
  }
  if (stock === "IN_STOCK" && own && own.quantityAvailable === 0) {
    return {
      ...base,
      key: `stock:${p.productId}:${fingerprint(["back", own.itemId, at])}`,
      headline: "Supplier is back in stock while your listing shows 0 available.",
      evidence: [evidence, `Your listing ${own.itemId}: 0 available (${day(own.observedAt)})`],
      change: { field: "quantity", from: 0, to: null, basis: "Restock quantity is your choice" },
      destructive: false,
      instruction: `If you want to sell again, set item ${own.itemId}'s quantity in Seller Hub.`,
      priority: 3,
    };
  }
  return null;
}

function researchAction(p: ActionProductInput): QueueAction | null {
  if (!p.monitoring?.actions.includes("RESEARCH REFRESH REQUIRED") || !p.monitoring.latest) return null;
  const l = p.monitoring.latest;
  const stale = [
    ["supplier price", l.sourcePrice.at],
    ["sold price", l.soldPrice.at],
    ["availability", l.availability.at],
  ].map(([k, at]) => `${k}: ${at ? `last seen ${day(at)}` : "not measured"}`);
  return {
    key: `research:${p.productId}:${fingerprint([l.at, l.sourcePrice.at, l.soldPrice.at, l.availability.at])}`,
    kind: "research",
    label: ACTION_LABEL.research,
    productId: p.productId,
    draftId: null,
    title: p.title,
    headline: "Evidence behind this decision is stale or missing.",
    evidence: stale,
    change: null,
    destructive: false,
    instruction: "Open the product and recapture the supplier page and the eBay sold results.",
    priority: 3,
    state: "open",
    decidedAt: null,
    href: `/products/${p.productId}`,
  };
}

function orderAction(o: ActionOrderInput, now: Date): QueueAction {
  const ageDays = Math.floor((now.getTime() - Date.parse(o.saleDate)) / DAY);
  return {
    key: `order:${o.saleId}:${o.state}`,
    kind: "order",
    label: ACTION_LABEL.order,
    productId: null,
    draftId: null,
    title: o.title,
    headline: o.state === "issue" ? "You marked a problem with this order." : `Sold ${ageDays <= 0 ? "today" : `${ageDays} day${ageDays === 1 ? "" : "s"} ago`} — no fulfilment recorded yet.`,
    evidence: [`${o.quantity} × sold ${day(o.saleDate)}${o.orderRef ? ` · ${o.orderRef}` : ""} (Seller Hub orders report)`],
    change: null,
    destructive: false,
    instruction: "Open Orders: choose a wholesale supplier or your own stock, order it yourself, then record it.",
    priority: o.state === "issue" || ageDays >= 2 ? 1 : 2,
    state: "open",
    decidedAt: null,
    href: `/orders#order-${o.saleId}`,
  };
}

function listingAction(d: ActionDraftInput): QueueAction | null {
  if (d.status !== "approved" || d.blocks.length) return null;
  return {
    key: `listing:${d.id}:${fingerprint([d.updatedAt])}`,
    kind: "listing",
    label: ACTION_LABEL.listing,
    productId: d.productId,
    draftId: d.id,
    title: d.title || "Untitled draft",
    headline: "Approved draft ready to list — NEEDS AUTHORISED EBAY CONNECTION to publish from Arbitra.",
    evidence: [`Approved ${day(d.updatedAt)}; no blocking checks`],
    change: { field: "listing", from: null, to: "export", basis: "Export the CSV worksheet or copy the listing text into Seller Hub" },
    destructive: false,
    instruction: "Export the approved draft (CSV or copy listing text) and create the listing in Seller Hub.",
    priority: 2,
    state: "open",
    decidedAt: null,
    href: `/studio/bulk?draft=${d.id}`,
  };
}

/** Build the queue and merge the user's stored decisions (a decision applies to one exact proposal). */
export function buildActionQueue(input: { products: ActionProductInput[]; drafts: ActionDraftInput[]; decisions: ActionDecision[]; now: Date; orders?: ActionOrderInput[] }): QueueAction[] {
  const decided = new Map(input.decisions.map((d) => [d.actionKey, d]));
  const out: QueueAction[] = [];
  for (const p of input.products) {
    for (const a of [stockAction(p, input.now), priceAction(p), researchAction(p)]) if (a) out.push(a);
  }
  for (const d of input.drafts) {
    const a = listingAction(d);
    if (a) out.push(a);
  }
  // order progress is recorded in Orders, never as a queue decision
  for (const o of input.orders ?? []) out.push(orderAction(o, input.now));
  const seen = new Set<string>();
  return out
    .filter((a) => (seen.has(a.key) ? false : (seen.add(a.key), true)))
    .map((a) => {
      const d = a.kind === "order" ? undefined : decided.get(a.key);
      return d ? { ...a, state: d.state, decidedAt: d.decidedAt } : a;
    })
    .sort((a, b) => Number(a.state !== "open") - Number(b.state !== "open") || a.priority - b.priority || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
}

export function queueCounts(actions: QueueAction[]) {
  const open = actions.filter((a) => a.state === "open" || a.state === "approved");
  return {
    open: open.filter((a) => a.state === "open").length,
    approved: open.filter((a) => a.state === "approved").length,
    price: open.filter((a) => a.kind === "price").length,
    stock: open.filter((a) => a.kind === "stock").length,
    listing: open.filter((a) => a.kind === "listing").length,
    research: open.filter((a) => a.kind === "research").length,
    order: open.filter((a) => a.kind === "order").length,
    urgent: open.filter((a) => a.priority === 1).length,
  };
}

/** Allowed transitions. Destructive approvals need `confirmed`. */
export function decide(action: QueueAction, to: ActionState, confirmed: boolean): { ok: true } | { ok: false; reason: string } {
  if (action.kind === "order") return { ok: false, reason: "Record order progress in Orders." };
  if (to === "approved" && action.destructive && !confirmed) return { ok: false, reason: "This removes the item from sale — confirm before approving." };
  if (to === "done" && action.state !== "approved" && action.kind !== "research") return { ok: false, reason: "Approve the change before marking it done." };
  if (to === action.state) return { ok: false, reason: "Nothing to change." };
  return { ok: true };
}
