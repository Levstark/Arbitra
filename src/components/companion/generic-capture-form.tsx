"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { newCaptureId, parseEdit } from "@/lib/companion/payload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

interface Outcome {
  status: "saved" | "duplicate";
  product: { id: string; title: string; isDemo: boolean; created: boolean } | null;
  refreshed: boolean;
  watchlisted: boolean;
  opportunity: { score: number | null; classification: string; confidence: string } | null;
  missing: string[];
  warnings: string[];
  links: { product: string | null; compare: string };
}

const EMPTY = { url: "", title: "", price: "", currency: "GBP", seller: "", shipping: "", delivery: "", availability: "", productId: "", rating: "", reviewCount: "", notes: "" };
const selectCls = "h-10 w-full rounded-md border border-input bg-surface-2/70 px-2 text-base sm:h-9 sm:text-sm focus-visible:border-core/60 focus-visible:ring-2 focus-visible:ring-core/30 focus-visible:outline-none";

/**
 * GENERIC CAPTURE for sites without an adapter (or without the extension): type or paste what the
 * page shows. Everything here is USER SUPPLIED; empty fields stay empty and are listed as missing.
 */
export function GenericCaptureForm({ products, initialUrl, initialProduct }: { products: Array<{ id: string; title: string; isDemo: boolean }>; initialUrl?: string; initialProduct?: string }) {
  const router = useRouter();
  const [f, setF] = useState({ ...EMPTY, url: initialUrl ?? "" });
  const [kind, setKind] = useState<"product" | "listing">("product");
  const [productId, setProductId] = useState(products.some((p) => p.id === initialProduct) ? initialProduct! : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(mode: "save" | "analyse" | "watch") {
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      let url: string;
      try {
        url = new URL(f.url.trim()).toString();
      } catch {
        throw new Error("Enter the page address (https://…).");
      }
      const num = (path: string, v: string) => parseEdit(path, v) as number | null;
      const asin = /^B0[A-Z0-9]{8}$/i.test(f.productId.trim()) ? f.productId.trim().toUpperCase() : null;
      const body = {
        contractVersion: 1,
        userInitiated: true,
        captureId: newCaptureId(),
        capturedAt: new Date().toISOString(),
        captureMethod: "manual_entry",
        adapter: { id: "manual", version: 1 },
        pageType: kind === "listing" ? "listing" : "generic",
        source: { url, domain: new URL(url).hostname.replace(/^www\./, ""), pageTitle: f.title || null },
        product:
          kind === "product"
            ? { title: f.title || null, url, price: num("product.price", f.price), currency: f.currency || null, seller: f.seller || null, shippingCost: num("product.shippingCost", f.shipping), deliveryEstimate: f.delivery || null, availability: f.availability || null, productId: f.productId || null, asin, starRating: num("product.starRating", f.rating), reviewCount: num("product.reviewCount", f.reviewCount) }
            : null,
        listing: kind === "listing" ? { title: f.title || null, price: num("listing.price", f.price), postage: num("listing.postage", f.shipping), currency: f.currency || null, seller: f.seller || null, listingId: f.productId || null } : null,
        supplier: kind === "product" && f.seller ? { name: f.seller, url, price: num("supplier.price", f.price), currency: f.currency || null } : null,
        fieldOrigins: {},
        unavailable: [],
        confidence: 0.5,
        notes: f.notes || null,
        options: { productId: productId || null, createProduct: true, addToWatchlist: mode === "watch" },
      };
      const res = await fetch("/api/companion/capture", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as Outcome & { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? `Request failed (${res.status})`);
      setOutcome(json);
      if (mode === "analyse" && json.links.product) router.push(json.links.product);
      else router.refresh();
    } catch (err) {
      setError(err instanceof TypeError ? "Can't reach Arbitra — check your connection and try again." : err instanceof Error ? err.message : "Couldn't save the capture.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-3"
      data-testid="generic-capture"
      onSubmit={(e) => {
        e.preventDefault();
        void submit("save");
      }}
    >
      <div className="flex flex-wrap gap-4 text-xs">
        <label className="flex items-center gap-1.5">
          <input type="radio" name="kind" checked={kind === "product"} onChange={() => setKind("product")} /> Product / supplier page (what it costs to buy)
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="kind" checked={kind === "listing"} onChange={() => setKind("listing")} /> Competitor listing (what others sell it for)
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-xs sm:col-span-2">
          <span className="font-medium">Page address *</span>
          <Input required type="url" value={f.url} onChange={set("url")} placeholder="https://shop.example.co.uk/product/…" data-testid="gc-url" />
        </label>
        <label className="space-y-1 text-xs sm:col-span-2">
          <span className="font-medium">Title *</span>
          <Input required value={f.title} onChange={set("title")} data-testid="gc-title" />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium">Price</span>
          <Input inputMode="decimal" value={f.price} onChange={set("price")} placeholder="12.99" data-testid="gc-price" />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium">Currency</span>
          <select className={selectCls} value={f.currency} onChange={set("currency")}>
            {["GBP", "EUR", "USD", "CAD", "AUD"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium">{kind === "listing" ? "Postage" : "Shipping cost"}</span>
          <Input inputMode="decimal" value={f.shipping} onChange={set("shipping")} placeholder="0.00" />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium">{kind === "listing" ? "Seller" : "Seller / supplier"}</span>
          <Input value={f.seller} onChange={set("seller")} data-testid="gc-seller" />
        </label>
        {kind === "product" ? (
          <>
            <label className="space-y-1 text-xs">
              <span className="font-medium">Delivery estimate</span>
              <Input value={f.delivery} onChange={set("delivery")} placeholder="3-5 days" />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">Availability</span>
              <select className={selectCls} value={f.availability} onChange={set("availability")}>
                <option value="">Not shown</option>
                <option value="in_stock">In stock</option>
                <option value="low_stock">Low stock</option>
                <option value="out_of_stock">Out of stock</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">Rating (0–5)</span>
              <Input inputMode="decimal" value={f.rating} onChange={set("rating")} />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">Review count</span>
              <Input inputMode="numeric" value={f.reviewCount} onChange={set("reviewCount")} />
            </label>
          </>
        ) : null}
        <label className="space-y-1 text-xs">
          <span className="font-medium">{kind === "listing" ? "Item number" : "Product ID / ASIN / SKU"}</span>
          <Input value={f.productId} onChange={set("productId")} />
        </label>
        <label className="space-y-1 text-xs sm:col-span-2 lg:col-span-3">
          <span className="font-medium">Link to one of your products (optional)</span>
          <select className={selectCls} value={productId} onChange={(e) => setProductId(e.target.value)} data-testid="gc-product">
            <option value="">{kind === "listing" ? "Not linked" : "Match by ID / address, or create a new product"}</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title.length > 70 ? `${p.title.slice(0, 67)}…` : p.title}
                {p.isDemo ? " (demo)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block space-y-1 text-xs">
        <span className="font-medium">Notes</span>
        <Textarea className="min-h-14 text-xs" value={f.notes} onChange={set("notes")} placeholder="Anything else you noticed (don't include buyer details)" />
      </label>
      {error ? (
        <p className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy} data-testid="gc-save">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          SAVE OBSERVATION
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void submit("analyse")} data-testid="gc-analyse">
          ANALYSE IN ARBITRA
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void submit("watch")} data-testid="gc-watch">
          ADD TO WATCHLIST
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { setF(EMPTY); setOutcome(null); setError(null); }}>
          CANCEL
        </Button>
      </div>
      {outcome ? (
        <div className="space-y-1 rounded-lg border border-good/40 bg-good/5 p-3 text-xs" data-testid="gc-outcome">
          <p className="font-semibold">
            {outcome.status === "saved" ? "Saved" : "Already captured today — saved in your history"} <Badge variant="default">USER SUPPLIED</Badge>
          </p>
          {outcome.product ? (
            <p>
              {outcome.product.created ? "New product: " : "Product: "}
              <Link className="text-primary underline" href={`/products/${outcome.product.id}`}>
                {outcome.product.title}
              </Link>
              {outcome.refreshed ? " — intelligence updated" : ""}
              {outcome.watchlisted ? " — on your watchlist" : ""}
            </p>
          ) : (
            <p className="text-muted-foreground">Not linked to a product.</p>
          )}
          {outcome.opportunity ? <p>Opportunity {outcome.opportunity.score ?? "—"}/100 · {outcome.opportunity.classification.replace(/_/g, " ")}</p> : null}
          {outcome.missing.length ? <p className="text-muted-foreground">Missing: {outcome.missing.join(", ")}</p> : null}
          {outcome.warnings.map((w) => (
            <p key={w} className="text-warn">
              {w}
            </p>
          ))}
          <Link className="text-primary underline" href={outcome.links.compare}>
            Compare with earlier captures
          </Link>
        </div>
      ) : null}
    </form>
  );
}
