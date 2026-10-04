import { ExternalLink, Package } from "lucide-react";
import type { SourceProduct } from "@/lib/domain/types";
import { formatMoney } from "@/lib/domain/format";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { KeyValue, Metric } from "@/components/metrics/metric";
import { SourceBadge } from "@/components/metrics/source-badge";

const AVAIL: Record<string, string> = { in_stock: "In stock", limited: "Limited stock", out_of_stock: "Out of stock", unknown: "Unknown" };

export function ProductImage({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
  return src ? (
    <img src={src} alt={alt} referrerPolicy="no-referrer" className={className ?? "size-full rounded-lg bg-muted object-contain"} />
  ) : (
    <div className={`${className ?? "size-full"} flex items-center justify-center rounded-lg bg-muted`}>
      <Package className="size-8 text-muted-foreground" />
    </div>
  );
}

export function SourceProductCard({ product }: { product: SourceProduct }) {
  const c = product.currency;
  const demoNotice = product.specs["Demo notice"];
  const specs = Object.entries(product.specs).filter(([k]) => !["Demo notice", "Model", "Brand"].includes(k));
  return (
    <Card className="gap-5">
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Source product</span>
          <SourceBadge source={product.source} />
        </div>
        <div className="flex gap-4">
          <div className="size-24 shrink-0 sm:size-28">
            <ProductImage src={product.imageUrl} alt={product.title} />
          </div>
          <div className="min-w-0 space-y-2">
            <h2 className="text-[15px] leading-snug font-medium">{product.title}</h2>
            <div className="flex flex-wrap gap-1.5">
              {product.asin ? <Badge variant="outline" className="font-mono">ASIN {product.asin}</Badge> : null}
              {product.brand ? <Badge variant="secondary">{product.brand}</Badge> : null}
              {product.prime.value ? <Badge variant="info">Prime</Badge> : null}
            </div>
            <a href={product.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              View on Amazon <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
        {demoNotice ? <p className="rounded-md border border-excellent/30 bg-excellent/10 px-3 py-2 text-xs text-excellent">{demoNotice}</p> : null}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Metric label="Amazon price" value={product.price} format={(v) => formatMoney(v, c)} size="lg" />
          <Metric label="Delivery" value={product.shipping} format={(v) => (v === 0 ? "Free" : formatMoney(v, c))} />
          <Metric label="Availability" value={product.availability} format={(v) => AVAIL[v] ?? v} />
          <Metric label="Rating" value={product.rating} format={(v) => `${v.toFixed(1)} ★`} />
          <Metric label="Reviews" value={product.reviewCount} format={(v) => v.toLocaleString("en-GB")} />
          <Metric label="Prime" value={product.prime} format={(v) => (v ? "Yes" : "No")} />
        </div>
        <div className="divide-y rounded-lg border px-3">
          <KeyValue label="Brand">{product.brand}</KeyValue>
          <KeyValue label="Model / MPN">{product.model ?? product.mpn}</KeyValue>
          <KeyValue label="GTIN / EAN / UPC">{product.gtin ? <span className="font-mono">{product.gtin}</span> : null}</KeyValue>
          <KeyValue label="Category">{product.category}</KeyValue>
          {specs.slice(0, 6).map(([k, v]) => (
            <KeyValue key={k} label={k}>
              {v}
            </KeyValue>
          ))}
          <KeyValue label="Checked">{new Date(product.checkedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</KeyValue>
        </div>
        {product.features.length ? (
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {product.features.slice(0, 5).map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
