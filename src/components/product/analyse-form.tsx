"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste, Loader2, ScanSearch } from "lucide-react";
import { ScanLoader } from "@/components/system/scan";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, api } from "@/lib/client-api";

/** What one analysis does, in order. Shown while the request runs — as the plan, never as fake per-step progress. */
const STEPS = ["Reading the product link", "Fetching the source product", "Building smart eBay searches", "Matching listings & separating variations", "Collecting sold data where available", "Scoring demand, competition, profit and risk"];

export function AnalyseForm({ demoProducts, initialUrl, showDetails }: { demoProducts: Array<{ asin: string; name: string }>; initialUrl?: string; showDetails?: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [manual, setManual] = useState<{ asin: string; url: string } | null>(showDetails && initialUrl ? { asin: "", url: initialUrl } : null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  async function submit(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setElapsed(0);
    // a real clock (time since the request started) — the server doesn't stream per-step progress, so none is invented
    const started = Date.now();
    timer.current = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    try {
      const res = await api<{ productId: string; warnings: string[] }>("/api/analyse-product", { body });
      res.warnings?.filter((w) => !w.toLowerCase().includes("demo")).slice(0, 3).forEach((w) => toast.message(w));
      router.push(`/products/${res.productId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "MANUAL_SOURCE_REQUIRED") {
        setManual({ asin: String(err.details?.asin ?? ""), url: String(err.details?.url ?? url) });
        setError(null);
      } else {
        const titles: Record<string, string> = {
          INVALID_URL: "That link doesn't look right",
          UNSUPPORTED_MARKETPLACE: "Marketplace not supported",
          PRODUCT_UNAVAILABLE: "Product unavailable",
          RATE_LIMITED: "Slow down a little",
          PROVIDER_AUTH: "API credentials problem",
          PROVIDER_ACCESS: "API access problem",
          PROVIDER_UNAVAILABLE: "Data provider unavailable",
          PROVIDER_NOT_CONFIGURED: "No data source configured",
        };
        setError({ title: err instanceof ApiError ? titles[err.code] ?? "Analysis failed" : "Analysis failed", message: err instanceof Error ? err.message : String(err) });
      }
      setBusy(false);
    } finally {
      if (timer.current) clearInterval(timer.current);
    }
  }

  async function paste() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setUrl(t.trim());
    } catch {
      toast.message("Clipboard access was blocked — paste with Ctrl/⌘+V instead.");
    }
  }

  return (
    <div className="space-y-4">
      <Card className="relative overflow-hidden border-core/25 before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-core/60 before:to-transparent">
        <CardContent className="space-y-4 py-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim()) submit({ url });
            }}
            className="space-y-3"
          >
            <Label htmlFor="amazon-url" className="label-caps text-[10.5px] text-core">
              Paste product URL or ASIN
            </Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Input
                  id="amazon-url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://www.amazon.co.uk/dp/XXXXXXXXXX"
                  className="h-12 pr-11 font-mono text-[15px]"
                  autoComplete="off"
                  disabled={busy}
                />
                <button type="button" onClick={paste} className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground hover:text-foreground" aria-label="Paste from clipboard">
                  <ClipboardPaste className="size-4" />
                </button>
              </div>
              <Button type="submit" size="lg" className="h-12 px-6 font-semibold tracking-wide" disabled={busy || !url.trim()}>
                {busy ? <Loader2 className="animate-spin" /> : <ScanSearch />} ANALYSE PRODUCT
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Paste an Amazon or supplier URL, or an ASIN. Stored captures and imports are used first; missing facts stay unavailable.</p>
          </form>
          {demoProducts.length ? (
            <div className="space-y-2 border-t border-border/70 pt-4">
              <p className="label-caps text-[10px]">Demo mode — try a sample product:</p>
              <div className="flex flex-wrap gap-2">
                {demoProducts.map((d) => (
                  <Button key={d.asin} type="button" variant="outline" size="sm" disabled={busy} onClick={() => setUrl(`https://www.amazon.co.uk/dp/${d.asin}`)}>
                    {d.name}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {busy ? (
        <ScanLoader
          label="Analysing product…"
          data-testid="analyse-progress"
          detail={
            <div className="space-y-2">
              <p className="font-mono tabular">{elapsed}s elapsed · usually under 30 seconds</p>
              <ol className="grid gap-1 sm:grid-cols-2">
                {STEPS.map((s, i) => (
                  <li key={s} className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-subtle tabular">{String(i + 1).padStart(2, "0")}</span>
                    <span>{s}</span>
                  </li>
                ))}
              </ol>
            </div>
          }
        />
      ) : null}

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{error.title}</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : null}

      {!demoProducts.length && !busy && !manual ? <Button type="button" variant="outline" disabled={!url.trim()} onClick={() => setManual({ asin: "", url })}>Enter product facts manually</Button> : null}
      {manual && !busy ? <ManualEntry asin={manual.asin} url={manual.url} onSubmit={(m) => submit({ url: manual.url || url, manual: m })} /> : null}
    </div>
  );
}

function ManualEntry({ asin, url, onSubmit }: { asin: string; url: string; onSubmit: (m: Record<string, unknown>) => void }) {
  const [availability, setAvailability] = useState("unknown");
  return (
    <Card className="border-info/30">
      <CardHeader>
        <CardTitle>Enter the product details</CardTitle>
        <CardDescription>
          No Amazon API is connected, so we don&apos;t fetch Amazon pages (no scraping). Copy these from the product page{asin ? ` for ${asin}` : ""} — values are labelled
          &ldquo;User supplied&rdquo;. Only configured official APIs are queried; otherwise imports and captures supply the evidence.{" "}
          <a href={url} target="_blank" rel="noopener noreferrer" className="text-core underline underline-offset-2">
            Open product page
          </a>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const s = (k: string) => String(f.get(k) ?? "").trim();
            const n = (k: string) => (s(k) === "" ? null : Number(s(k)));
            onSubmit({
              title: s("title"),
              price: n("price"),
              shipping: n("shipping"),
              brand: s("brand") || null,
              category: s("category") || null, features: s("features").split("\n").filter(Boolean),
              model: s("model") || null, mpn: s("mpn") || null,
              gtin: s("gtin") || null,
              colour: s("colour") || null,
              size: s("size") || null,
              packSize: n("packSize"),
              rating: n("rating"),
              reviewCount: n("reviewCount"),
              availability,
            });
          }}
        >
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="m-title">Product title *</Label>
            <Input id="m-title" name="title" required minLength={5} placeholder="Full title as shown on Amazon" />
          </div>
          <F id="price" label="Price (£), if known" inputMode="decimal" />
          <F id="shipping" label="Delivery cost (£)" inputMode="decimal" placeholder="0 if free" />
          <F id="brand" label="Brand" />
          <F id="category" label="Category" />
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="m-features">Known features (one per line)</Label><textarea id="m-features" name="features" className="min-h-28 w-full rounded-md border border-input bg-background p-3 text-base" /></div>
          <F id="model" label="Model number" />
          <F id="mpn" label="Manufacturer part number, if known" />
          <F id="gtin" label="EAN / UPC (if shown)" inputMode="numeric" />
          <F id="packSize" label="Pack size" inputMode="numeric" placeholder="1" />
          <F id="colour" label="Colour" />
          <F id="size" label="Size" />
          <F id="rating" label="Rating (0–5)" inputMode="decimal" />
          <F id="reviewCount" label="Number of reviews" inputMode="numeric" />
          <div className="space-y-1.5">
            <Label>Availability</Label>
            <Select value={availability} onValueChange={setAvailability}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="in_stock">In stock</SelectItem>
                <SelectItem value="limited">Limited stock</SelectItem>
                <SelectItem value="out_of_stock">Out of stock</SelectItem>
                <SelectItem value="unknown">Not sure</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end sm:col-span-2">
            <Button type="submit">
              <ScanSearch /> Analyse with these details
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function F({ id, label, ...rest }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`m-${id}`}>{label}</Label>
      <Input id={`m-${id}`} name={id} {...rest} />
    </div>
  );
}
