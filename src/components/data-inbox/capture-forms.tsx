"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste, Loader2, Save } from "lucide-react";
import { buildCaptureRequest, type CaptureKind } from "@/lib/ingestion/companion";
import type { ImportOutcome } from "@/lib/ingestion/outcome";
import { extractResearchText, hasResearchValues } from "@/lib/ingestion/research-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { submitCapture } from "./import-client";
import { ImportOutcomeView } from "./import-summary";
import type { ProductOption } from "./import-uploader";

const selectCls = "h-10 w-full rounded-md border border-input bg-surface-2/70 px-2 text-base sm:h-9 sm:text-sm focus-visible:border-core/60 focus-visible:ring-2 focus-visible:ring-core/30 focus-visible:outline-none";

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="space-y-1 text-xs">
      <span className="font-medium">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function useCapture(kind: CaptureKind) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  async function save(fields: Record<string, string>, opts: { productId?: string | null; createProduct?: boolean }) {
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const out = await submitCapture(buildCaptureRequest(kind, fields, { ...opts, sourceType: "manual" }));
      setOutcome(out);
      router.refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the capture.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, outcome, save };
}

function ProductSelect({ products, value, onChange, allowNone = "Not linked (match by search words)" }: { products: ProductOption[]; value: string; onChange: (v: string) => void; allowNone?: string }) {
  return (
    <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)} data-testid="capture-product">
      <option value="">{allowNone}</option>
      {products.map((p) => (
        <option key={p.id} value={p.id}>
          {p.title.length > 70 ? `${p.title.slice(0, 67)}…` : p.title}
          {p.isDemo ? " (demo)" : ""}
        </option>
      ))}
    </select>
  );
}

const RESEARCH_EMPTY = { query: "", period: "Last 90 days", avgSoldPrice: "", soldPriceMin: "", soldPriceMax: "", sellThrough: "", totalSold: "", sellerCount: "", avgShipping: "", freeShipping: "", trend: "", filters: "", notes: "" };

/** Fast capture of the numbers shown in eBay Seller Hub → Research → Product Research. Nothing is filled in for you except from your own paste. */
export function ResearchCaptureForm({ products, defaultProductId }: { products: ProductOption[]; defaultProductId?: string | null }) {
  const [f, setF] = useState(RESEARCH_EMPTY);
  const [productId, setProductId] = useState(defaultProductId ?? "");
  const [paste, setPaste] = useState("");
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const { busy, error, outcome, save } = useCapture("product_research");
  const set = (k: keyof typeof RESEARCH_EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  function readPaste() {
    const v = extractResearchText(paste);
    if (!hasResearchValues(v)) {
      setPasteNote("No Product Research values found in the pasted text — type them in below.");
      return;
    }
    const range = v.soldPriceRange?.match(/([\d.,]+)\s*[-–]\s*[£$€]?\s*([\d.,]+)/);
    setF((x) => ({
      ...x,
      avgSoldPrice: v.avgSoldPrice ?? x.avgSoldPrice,
      soldPriceMin: range ? range[1] : x.soldPriceMin,
      soldPriceMax: range ? range[2] : x.soldPriceMax,
      sellThrough: v.sellThrough ?? x.sellThrough,
      totalSold: v.totalSold ?? x.totalSold,
      sellerCount: v.sellerCount ?? x.sellerCount,
      avgShipping: v.avgShipping ?? x.avgShipping,
      freeShipping: v.freeShipping ?? x.freeShipping,
      trend: v.trend ?? x.trend,
    }));
    setPasteNote("Values read from your paste — check them before saving.");
  }

  return (
    <form
      className="space-y-3 rounded-xl border p-4"
      data-testid="research-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const fields = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== ""));
        if (await save(fields, { productId: productId || null })) setF((x) => ({ ...RESEARCH_EMPTY, query: x.query, period: x.period }));
      }}
    >
      <div>
        <h3 className="text-sm font-semibold">Capture eBay Product Research</h3>
        <p className="text-xs text-muted-foreground">Copy the figures from Seller Hub → Research → Product Research (sold tab) for your search. Saved as EBAY_PRODUCT_RESEARCH_USER_SUPPLIED — leave unknown fields empty; nothing is estimated.</p>
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer font-medium text-primary select-none">
          <ClipboardPaste className="mr-1 inline size-3.5" />
          Paste the Product Research summary to fill the numbers
        </summary>
        <Textarea className="mt-2 min-h-24 text-xs" placeholder="e.g. Avg sold price £27.99 · Sell-through 62% · Total sold 540 · Total sellers 38…" value={paste} onChange={(e) => setPaste(e.target.value)} data-testid="research-paste" />
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={readPaste} disabled={!paste.trim()}>
          Read values
        </Button>
        {pasteNote ? <p className="mt-1 text-muted-foreground">{pasteNote}</p> : null}
      </details>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Search query *">
          <Input required value={f.query} onChange={set("query")} placeholder="pet water fountain 2l" data-testid="research-query" />
        </Field>
        <Field label="Period">
          <select className={selectCls} value={f.period} onChange={set("period")}>
            {["Last 30 days", "Last 90 days", "Last 6 months", "Last 1 year", "Last 2 years", "Last 3 years"].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Average sold price">
          <Input inputMode="decimal" value={f.avgSoldPrice} onChange={set("avgSoldPrice")} placeholder="27.99" data-testid="research-avg" />
        </Field>
        <Field label="Sold price range (min – max)">
          <div className="flex gap-1">
            <Input inputMode="decimal" value={f.soldPriceMin} onChange={set("soldPriceMin")} placeholder="min" />
            <Input inputMode="decimal" value={f.soldPriceMax} onChange={set("soldPriceMax")} placeholder="max" />
          </div>
        </Field>
        <Field label="Sell-through %">
          <Input inputMode="decimal" value={f.sellThrough} onChange={set("sellThrough")} placeholder="62" data-testid="research-str" />
        </Field>
        <Field label="Total sold">
          <Input inputMode="numeric" value={f.totalSold} onChange={set("totalSold")} placeholder="540" data-testid="research-sold" />
        </Field>
        <Field label="Total sellers">
          <Input inputMode="numeric" value={f.sellerCount} onChange={set("sellerCount")} placeholder="38" data-testid="research-sellers" />
        </Field>
        <Field label="Average shipping">
          <Input inputMode="decimal" value={f.avgShipping} onChange={set("avgShipping")} placeholder="0.00" />
        </Field>
        <Field label="Free shipping %">
          <Input inputMode="decimal" value={f.freeShipping} onChange={set("freeShipping")} placeholder="85" />
        </Field>
        <Field label="Trend">
          <select className={selectCls} value={f.trend} onChange={set("trend")}>
            <option value="">Not recorded</option>
            <option value="up">Rising</option>
            <option value="flat">Stable</option>
            <option value="down">Falling</option>
          </select>
        </Field>
        <Field label="Filters used">
          <Input value={f.filters} onChange={set("filters")} placeholder="New, UK only, Buy it now" />
        </Field>
        <Field label="Link to product">
          <ProductSelect products={products} value={productId} onChange={setProductId} />
        </Field>
      </div>
      <Field label="Notes">
        <Textarea className="min-h-16 text-xs" value={f.notes} onChange={set("notes")} placeholder="Anything you noticed (your own notes — don't include buyer details)" />
      </Field>
      {error ? (
        <p className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy || !f.query.trim()} data-testid="research-save">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
        Save research capture
      </Button>
      {outcome ? <ImportOutcomeView outcome={outcome} /> : null}
    </form>
  );
}

const SUPPLIER_EMPTY = { supplier: "Amazon UK", productUrl: "", supplierRef: "", title: "", price: "", postage: "", delivery: "", stock: "", variation: "", brand: "" };

/** Manual capture of a supplier product page (no Amazon API, no automated fulfilment). */
export function SupplierCaptureForm({ products }: { products: ProductOption[] }) {
  const [f, setF] = useState(SUPPLIER_EMPTY);
  const [productId, setProductId] = useState("");
  const [createProduct, setCreateProduct] = useState(true);
  const { busy, error, outcome, save } = useCapture("supplier_products");
  const set = (k: keyof typeof SUPPLIER_EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form
      className="space-y-3 rounded-xl border p-4"
      data-testid="supplier-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const fields = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== ""));
        if (await save(fields, { productId: productId || null, createProduct: !productId && createProduct })) setF(SUPPLIER_EMPTY);
      }}
    >
      <div>
        <h3 className="text-sm font-semibold">Capture a supplier product</h3>
        <p className="text-xs text-muted-foreground">Record what the supplier page shows right now. Each capture is a new observation (price, stock and delivery history) — earlier captures are never overwritten. Arbitra never buys or fulfils orders for you.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Supplier *">
          <Input required value={f.supplier} onChange={set("supplier")} data-testid="supplier-name" />
        </Field>
        <Field label="Product title *">
          <Input required value={f.title} onChange={set("title")} placeholder="Stainless steel pet water fountain 2L" data-testid="supplier-title" />
        </Field>
        <Field label="Product URL">
          <Input type="url" value={f.productUrl} onChange={set("productUrl")} placeholder="https://www.amazon.co.uk/dp/…" />
        </Field>
        <Field label="SKU / ASIN">
          <Input value={f.supplierRef} onChange={set("supplierRef")} placeholder="B0…" data-testid="supplier-ref" />
        </Field>
        <Field label="Price *">
          <Input required inputMode="decimal" value={f.price} onChange={set("price")} placeholder="12.50" data-testid="supplier-price" />
        </Field>
        <Field label="Postage">
          <Input inputMode="decimal" value={f.postage} onChange={set("postage")} placeholder="0.00" />
        </Field>
        <Field label="Estimated delivery">
          <Input value={f.delivery} onChange={set("delivery")} placeholder="2-3 days" />
        </Field>
        <Field label="Stock">
          <select className={selectCls} value={f.stock} onChange={set("stock")} data-testid="supplier-stock">
            <option value="">Not recorded</option>
            <option value="In stock">In stock</option>
            <option value="Low stock">Low stock</option>
            <option value="Out of stock">Out of stock</option>
          </select>
        </Field>
        <Field label="Variation">
          <Input value={f.variation} onChange={set("variation")} placeholder="Colour / size" />
        </Field>
        <Field label="Brand">
          <Input value={f.brand} onChange={set("brand")} />
        </Field>
        <Field label="Link to product">
          <ProductSelect products={products} value={productId} onChange={setProductId} allowNone="Match by SKU / URL, or create a new product" />
        </Field>
      </div>
      {!productId ? (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={createProduct} onChange={(e) => setCreateProduct(e.target.checked)} />
          If no product matches, create one from this capture (real data — no demo values, no invented eBay listings)
        </label>
      ) : null}
      {error ? (
        <p className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy || !f.title.trim() || !f.price.trim()} data-testid="supplier-save">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
        Save supplier capture
      </Button>
      {outcome ? <ImportOutcomeView outcome={outcome} /> : null}
    </form>
  );
}
