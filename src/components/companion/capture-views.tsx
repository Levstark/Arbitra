import Link from "next/link";
import { FIELD_LABELS, type ProvenanceCategory } from "@/lib/companion/fields";
import type { CaptureRowView } from "@/lib/services/companion/capture-service";
import { Badge } from "@/components/ui/badge";
import { CategoryChip, OriginChip } from "./provenance";

const money = (n: unknown, cur: unknown) => (typeof n === "number" ? `${cur === "GBP" || !cur ? "£" : `${String(cur)} `}${n.toFixed(2)}` : "—");
const ADAPTER_LABEL: Record<string, string> = { amazon: "Amazon product", ebay_listing: "eBay listing", google_trends: "Google Trends", generic: "Generic page", manual: "Typed in" };
const th = "px-2 py-1.5 text-left font-mono text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase";
const td = "px-2 py-1.5";

function headlineValue(c: CaptureRowView): string {
  const p = c.payload.product;
  const l = c.payload.listing;
  const t = c.payload.trend;
  if (l?.price != null) return `${money(l.price, l.currency)}${l.postage != null ? ` + ${money(l.postage, l.currency)}` : ""}`;
  if (p?.price != null) return money(p.price, p.currency);
  if (t?.query) return `“${t.query}”`;
  return "—";
}

/** Capture history: every capture with its provenance category, link and missing-field count. */
export function CaptureHistory({ captures, titles }: { captures: CaptureRowView[]; titles: Map<string, string> }) {
  if (!captures.length) return <p className="rounded-lg border border-dashed border-border-strong/60 bg-surface-1/40 px-3 py-4 text-center text-xs text-muted-foreground">No captures yet. Use the extension on a product page, or the generic capture form above.</p>;
  return (
    <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none" data-testid="capture-history">
      <table className="w-full text-xs">
        <thead className="bg-surface-2/70">
          <tr>
            {["Captured", "Page", "Adapter", "Value", "Provenance", "Product", "Missing", ""].map((h, i) => (
              <th key={`${h}-${i}`} className={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {captures.map((c) => (
            <tr key={c.id} className="border-t border-border/60 align-top transition-colors hover:bg-surface-2/40">
              <td className={td}>
                {c.capturedAt.slice(0, 16).replace("T", " ")}
                {c.status === "duplicate" ? <Badge variant="muted" className="ml-1 text-[9px]">duplicate</Badge> : null}
              </td>
              <td className={`${td} max-w-64`}>
                <span className="line-clamp-1" title={c.pageTitle ?? c.sourceUrl}>
                  {c.payload.product?.title ?? c.payload.listing?.title ?? c.payload.trend?.query ?? (c.payload.results?.query ? `eBay results — ${c.payload.results.query} (${c.payload.results.items.length} rows)` : null) ?? c.pageTitle ?? c.sourceUrl}
                </span>
                <span className="block text-[10px] text-muted-foreground">{c.sourceDomain}</span>
              </td>
              <td className={td}>{ADAPTER_LABEL[c.adapter] ?? c.adapter}</td>
              <td className={`${td} font-mono tabular-nums`}>{headlineValue(c)}</td>
              <td className={td}>
                <CategoryChip category={c.provenanceCategory} />
              </td>
              <td className={td}>
                {c.productId ? (
                  <Link className="text-core underline-offset-2 hover:underline" href={`/products/${c.productId}`}>
                    {(titles.get(c.productId) ?? "product").slice(0, 40)}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">not linked</span>
                )}
              </td>
              <td className={td}>{c.unavailable.length || "—"}</td>
              <td className={td}>
                <Link className="text-core underline-offset-2 hover:underline" href={`/companion/captures/${c.id}`}>
                  Details
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const DETAIL_FIELDS: Record<string, string[]> = {
  product: ["product.title", "product.price", "product.previousPrice", "product.currency", "product.availability", "product.availabilityText", "product.deliveryEstimate", "product.deliveryDaysMax", "product.shippingCost", "product.seller", "product.starRating", "product.reviewCount", "product.asin", "product.sku", "product.brand", "product.model", "product.mpn", "product.gtin", "product.colour", "product.size", "product.material", "product.category", "product.variation", "product.salesIndicator"],
  listing: ["listing.title", "listing.listingId", "listing.price", "listing.postage", "listing.currency", "listing.condition", "listing.seller", "listing.sellerFeedbackPct", "listing.sellerFeedbackScore", "listing.soldIndicator", "listing.soldCount"],
  reviews: ["reviews.averageRating", "reviews.reviewCount", "reviews.distribution"],
  trend: ["trend.query", "trend.region", "trend.period", "trend.values"],
};
const EXTRA: Record<string, string> = { "product.availabilityText": "Availability (as shown)", "product.deliveryDaysMax": "Delivery days (max)", "product.gtin": "GTIN / EAN", "product.sku": "SKU", "product.salesIndicator": "Visible indicator (not sales data)", "listing.sellerFeedbackPct": "Seller feedback %", "listing.sellerFeedbackScore": "Seller feedback score", "listing.soldIndicator": "Sold indicator (as shown)", "listing.soldCount": "Sold count (parsed)" };

const MONEY_FIELDS = new Set(["product.price", "product.previousPrice", "product.shippingCost", "listing.price", "listing.postage", "supplier.price", "supplier.postage"]);
const COUNT_FIELDS = new Set(["product.reviewCount", "reviews.reviewCount", "listing.sellerFeedbackScore", "listing.soldCount"]);
const STOCK_WORDS: Record<string, string> = { in_stock: "In stock", low_stock: "Low stock", out_of_stock: "Out of stock", unknown: "Not shown" };
const SYMBOL: Record<string, string> = { GBP: "£", EUR: "€", USD: "$" };

/** A captured value in readable form: £ amounts, words for stock, thousands separators, 5★ first. */
function show(v: unknown, path = "", currency: string | null = null): string {
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return v.length ? (typeof v[0] === "object" ? `${v.length} values` : v.join(", ")) : "";
  if (typeof v === "object")
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined)
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(([k, x]) => `${k}★ ${String(x)}%`)
      .join(" · ");
  if (typeof v === "number" && MONEY_FIELDS.has(path)) {
    const sym = currency ? (SYMBOL[currency] ?? `${currency} `) : "";
    return `${sym}${v.toFixed(2)}${v === 0 && /shipping|postage/i.test(path) ? " (free)" : ""}`;
  }
  if (typeof v === "number" && COUNT_FIELDS.has(path)) return v.toLocaleString("en-GB");
  if (path.endsWith("deliveryDaysMax") && typeof v === "number") return v > 60 ? "not reliable (the date shown had already passed)" : `${v} day${v === 1 ? "" : "s"}`;
  if (path.endsWith(".availability") && typeof v === "string") return STOCK_WORDS[v] ?? v.replace(/_/g, " ");
  return String(v);
}

/** One capture field by field, each with its origin (DIRECTLY OBSERVED / USER SUPPLIED / INFERRED) or "missing". */
export function CaptureDetail({ capture }: { capture: CaptureRowView }) {
  const sections = (["product", "listing", "reviews", "trend"] as const).filter((s) => capture.payload[s]);
  return (
    <div className="space-y-4" data-testid="capture-detail">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <CategoryChip category={capture.provenanceCategory as ProvenanceCategory} />
        <span>{ADAPTER_LABEL[capture.adapter] ?? capture.adapter}</span>
        <span>·</span>
        <a className="text-core underline-offset-2 hover:underline" href={capture.sourceUrl} target="_blank" rel="noreferrer noopener">
          {capture.sourceUrl}
        </a>
        <span>· captured {capture.capturedAt.slice(0, 16).replace("T", " ")} · completeness {Math.round(capture.confidence * 100)}%</span>
      </div>
      {sections.map((s) => (
        <div key={s} tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none">
          <table className="w-full text-xs">
            <thead className="bg-surface-2/70">
              <tr>
                <th className={th}>{s === "product" ? "Product / supplier" : s === "listing" ? "Listing" : s === "reviews" ? "Reviews" : "Trend"}</th>
                <th className={th}>Value</th>
                <th className={th}>Provenance</th>
              </tr>
            </thead>
            <tbody>
              {DETAIL_FIELDS[s].map((path) => {
                const v = show((capture.payload[s] as Record<string, unknown> | null)?.[path.split(".")[1]], path, (capture.payload.product as { currency?: string | null } | null)?.currency ?? (capture.payload.listing as { currency?: string | null } | null)?.currency ?? null);
                return (
                  <tr key={path} className="border-t">
                    <td className={`${td} text-muted-foreground`}>{EXTRA[path] ?? FIELD_LABELS[path] ?? path}</td>
                    <td className={`${td} max-w-96`}>{v || <span className="text-muted-foreground">not captured</span>}</td>
                    <td className={td}>{v ? <OriginChip origin={capture.fieldOrigins[path]} /> : <Badge variant="muted" className="text-[10px] uppercase">missing</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      {capture.payload.results ? <ResultRows results={capture.payload.results} /> : null}
      {capture.payload.reviews?.excerpts?.length ? (
        <div className="rounded-md border border-border/70 bg-surface-1/50 p-3 text-xs">
          <p className="mb-1 font-medium">Review excerpts you captured (no reviewer names)</p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {capture.payload.reviews.excerpts.map((e, i) => (
              <li key={i}>“{e}”</li>
            ))}
          </ul>
        </div>
      ) : null}
      {capture.payload.notes ? <p className="text-xs text-muted-foreground">Notes: {capture.payload.notes}</p> : null}
    </div>
  );
}

const RESULT_KIND: Record<string, string> = { sold: "Sold items", completed: "Completed items", search: "Active listings" };

/** The rows of a captured eBay results page exactly as shown (first 100). */
function ResultRows({ results }: { results: NonNullable<CaptureRowView["payload"]["results"]> }) {
  const shown = results.items.slice(0, 100);
  const money = (n: number | null, cur: string | null) => (n === null ? "—" : `${cur && cur !== "GBP" ? `${cur} ` : "£"}${n.toFixed(2)}`);
  return (
    <div className="space-y-2" data-testid="capture-results">
      <p className="text-xs text-muted-foreground">
        <strong className="text-foreground">{RESULT_KIND[results.kind] ?? results.kind}</strong>
        {results.query ? <> for “{results.query}”</> : null} · page {results.pageNumber}
        {results.totalResults !== null ? ` · ${results.totalResults.toLocaleString("en-GB")} results on eBay` : ""} · {results.items.length} rows captured. Every row is checked against the linked product; only EXACT and STRONG matches count as its sales.
      </p>
      <div tabIndex={0} role="region" aria-label="Captured result rows" className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none">
        <table className="w-full min-w-[640px] text-xs">
          <thead className="bg-surface-2/70">
            <tr>
              <th className={th}>#</th>
              <th className={th}>Title</th>
              <th className={th}>Price</th>
              <th className={th}>Postage</th>
              <th className={th}>Condition</th>
              <th className={th}>Seller</th>
              <th className={th}>{results.kind === "search" ? "Sold counter" : "Sold / ended"}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={`${i.position}-${i.itemId ?? i.title}`} className="border-t align-top">
                <td className={`${td} font-mono text-muted-foreground`}>{i.position}</td>
                <td className={`${td} max-w-80 break-words`}>
                  {i.title}
                  {i.promoted ? <Badge variant="muted" className="ml-1 text-[9.5px] uppercase">sponsored</Badge> : null}
                  {i.bestOffer === "accepted" ? <Badge variant="muted" className="ml-1 text-[9.5px] uppercase">best offer accepted</Badge> : null}
                </td>
                <td className={`${td} font-mono whitespace-nowrap`}>{i.price === null && i.bestOffer === "accepted" ? "offer (hidden)" : money(i.price, i.currency)}</td>
                <td className={`${td} font-mono whitespace-nowrap`}>{i.postage === 0 ? "free" : money(i.postage, i.currency)}</td>
                <td className={td}>{i.condition ?? "—"}</td>
                <td className={td}>{i.seller ?? "—"}</td>
                <td className={`${td} whitespace-nowrap`}>{results.kind === "search" ? (i.quantitySoldText ?? "—") : i.endedAt ? i.endedAt.slice(0, 10) : "date not shown"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {results.items.length > shown.length ? <p className="text-xs text-muted-foreground">…and {results.items.length - shown.length} more rows (all stored).</p> : null}
    </div>
  );
}

/** This capture next to earlier captures of the same product or page. */
export function CaptureComparison({ capture, earlier }: { capture: CaptureRowView; earlier: CaptureRowView[] }) {
  const rows = [capture, ...earlier].slice(0, 12);
  const val = (c: CaptureRowView, f: (c: CaptureRowView) => unknown) => {
    const v = f(c);
    return v === null || v === undefined || v === "" ? "—" : String(v);
  };
  const cols: Array<[string, (c: CaptureRowView) => unknown]> = [
    ["Captured", (c) => c.capturedAt.slice(0, 16).replace("T", " ")],
    ["Site", (c) => c.sourceDomain],
    ["Price", (c) => (c.payload.listing?.price != null ? money(c.payload.listing.price, c.payload.listing.currency) : c.payload.product?.price != null ? money(c.payload.product.price, c.payload.product.currency) : null)],
    ["Postage", (c) => (c.payload.listing?.postage != null ? money(c.payload.listing.postage, c.payload.listing.currency) : c.payload.product?.shippingCost != null ? money(c.payload.product.shippingCost, c.payload.product.currency) : null)],
    ["Availability", (c) => c.payload.product?.availability?.replace(/_/g, " ")],
    ["Delivery", (c) => c.payload.product?.deliveryEstimate],
    ["Rating", (c) => c.payload.reviews?.averageRating ?? c.payload.product?.starRating],
    ["Reviews", (c) => c.payload.reviews?.reviewCount ?? c.payload.product?.reviewCount],
    ["Seller", (c) => c.payload.listing?.seller ?? c.payload.product?.seller],
  ];
  return (
    <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none" data-testid="capture-compare">
      <table className="w-full text-xs">
        <thead className="bg-surface-2/70">
          <tr>
            {cols.map(([h]) => (
              <th key={h} className={th}>
                {h}
              </th>
            ))}
            <th className={th}>Provenance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => (
            <tr key={c.id} className={`border-t border-border/60 ${i === 0 ? "bg-core/[0.06]" : ""}`}>
              {cols.map(([h, f]) => (
                <td key={h} className={`${td} max-w-48 truncate`}>
                  {i === 0 && h === "Captured" ? <strong>{val(c, f)} (this)</strong> : val(c, f)}
                </td>
              ))}
              <td className={td}>
                <CategoryChip category={c.provenanceCategory} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 1 ? <p className="border-t px-2 py-2 text-xs text-muted-foreground">No earlier captures of this product yet — capture it again later to see changes.</p> : null}
    </div>
  );
}
