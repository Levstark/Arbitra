"use client";

import Link from "next/link";
import { ExternalLink, ScanSearch, Search, Shuffle, Users } from "lucide-react";
import { formatMoney } from "@/lib/domain/format";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { VerdictChip } from "@/components/system/verdict";
import { DECISION_LABELS, DECISION_TONE, STRENGTH_LABELS, type Decision, type EvidenceStrength } from "@/lib/analyst/decision";
import { ScoreNumber } from "@/components/metrics/score";
import { MatchBadge } from "@/components/metrics/match-badge";
import { SourceBadge } from "@/components/metrics/source-badge";
import { ProductImage } from "@/components/product/source-product-card";
import { QuickSaveButton } from "@/components/product/product-actions";

const WINDOWS = ["1", "3", "7", "14", "30", "60", "90"] as const;

// Shapes mirror opportunityCard() / the asin_list card in scan-service.ts
type Windows = Record<string, number | null | undefined>;
export interface ListingCard {
  kind: "listing";
  listing: { listingId: string; legacyItemId: string | null; title: string; url: string; imageUrl: string | null; price: number; shipping: number | null; currency: string; seller: string; feedbackScore: number | null; source: string };
  listingSales: { windows: Windows; lastSoldAt: string | null; source: string; method: string } | null;
  productSales: { windows: Windows; source: string };
  supplier: { asin: string | null; title: string; url: string; price: number | null; matchScore: number; matchLabel: string; differences: string[] } | null;
  competitors: number;
  uniqueSellers: number;
  medianPrice: number | null;
  breakEven: number | null;
  profit: number | null;
  marginPct: number | null;
  opportunity: number | null;
  verdict: string;
  verdictReason: string;
  dataConfidence: number;
  productId: string | null;
  isDemo: boolean;
}
export interface ProductCardData {
  kind: "product";
  productId: string;
  asin: string | null;
  title: string;
  imageUrl: string | null;
  sourcePrice: number | null;
  medianPrice: number | null;
  competitors: number;
  uniqueSellers: number;
  productSales: { windows: Windows; source: string };
  lastSoldAt: string | null;
  breakEven: number | null;
  profit: number | null;
  marginPct: number | null;
  matchConfidence: number | null;
  opportunity: number | null;
  verdict: string;
  isDemo: boolean;
  /** The product's current decision (added when the scan is read, once it has finished). */
  decision?: Decision;
  strength?: EvidenceStrength;
}

function SalesStrip({ windows, source, label }: { windows: Windows; source: string; label: string }) {
  return (
    <div className="space-y-1">
      <div className="label-caps flex items-center gap-1.5">
        {label} <SourceBadge source={source} />
      </div>
      <div className="grid grid-cols-7 overflow-hidden rounded-md border border-border/70 text-center text-[11px]">
        {WINDOWS.map((w) => (
          <div key={w} className="border-r border-border/60 last:border-r-0">
            <div className="bg-surface-2/70 py-0.5 font-mono text-[10px] text-muted-foreground">{w}d</div>
            <div className={`py-1 font-mono font-medium tabular ${windows?.[w] == null ? "text-subtle" : ""}`}>{windows?.[w] ?? "—"}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Fact({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="label-caps truncate text-[9.5px]">{label}</div>
      <div className={`truncate font-mono text-[13px] font-medium tabular ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

export function ScanResultCard({ data, currency }: { data: ListingCard | ProductCardData; currency: string }) {
  if (data.kind === "product") return <ProductResult d={data} currency={currency} />;
  const d = data;
  const l = d.listing;
  const marginTone = d.marginPct === null ? "text-muted-foreground" : d.marginPct >= 15 ? "text-good" : d.marginPct >= 0 ? "text-ok" : "text-bad";
  const amazonSearch = `https://www.amazon.co.uk/s?k=${encodeURIComponent(l.title.split(" ").slice(0, 8).join(" "))}`;
  return (
    <Card className="gap-3.5 px-3.5 py-3.5 transition-colors hover:border-border-strong sm:px-4 sm:py-4">
      <div className="flex gap-3">
        <div className="size-16 shrink-0 sm:size-20">
          <ProductImage src={l.imageUrl} alt="" size={80} className="size-16 rounded-md border border-border/60 bg-surface-2 object-contain sm:size-20" />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <a href={l.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-sm leading-snug font-medium hover:underline">
            {l.title}
          </a>
          <div className="flex flex-wrap items-center gap-1.5">
            <VerdictBadge code={d.verdict} />
            {d.isDemo ? <SourceBadge source="demo" /> : null}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="label-caps text-[9.5px]">Opportunity</div>
          <ScoreNumber score={d.opportunity} className="font-mono text-2xl" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-md border border-border/60 bg-surface-1/50 p-2.5 min-[420px]:grid-cols-3">
        <Fact label="Price" value={formatMoney(l.price + (l.shipping ?? 0), currency)} />
        <Fact label="Source cost" value={d.supplier?.price != null ? formatMoney(d.supplier.price, currency) : <span className="text-xs text-muted-foreground italic">No supplier match</span>} />
        <Fact label="Match confidence" value={d.supplier ? <MatchBadge score={d.supplier.matchScore} showLabel={false} /> : "—"} />
        <Fact label="Matched competitors" value={d.competitors} />
        <Fact label="Unique sellers" value={d.uniqueSellers} />
        <Fact label="Last sold" value={d.listingSales?.lastSoldAt ? new Date(d.listingSales.lastSoldAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"} />
        <Fact label="Break-even" value={formatMoney(d.breakEven, currency)} />
        <Fact label="Profit" value={formatMoney(d.profit, currency)} tone={marginTone} />
        <Fact label="Margin" value={d.marginPct === null ? "—" : `${d.marginPct.toFixed(1)}%`} tone={marginTone} />
        <Fact label="Item number" value={<span className="font-mono text-xs">{l.legacyItemId ?? l.listingId}</span>} />
        <Fact label="Seller" value={l.seller} />
        <Fact label="Data confidence" value={`${d.dataConfidence}%`} />
      </div>
      {d.listingSales ? <SalesStrip windows={d.listingSales.windows} source={d.listingSales.source} label="This listing sold" /> : <p className="text-xs text-muted-foreground italic">Sold data unavailable for this listing.</p>}
      {d.supplier?.differences.length ? (
        <div className="rounded-md border border-warn/30 bg-warn/5 px-3 py-2 text-[11px] text-warn">Supplier match differences: {d.supplier.differences.slice(0, 3).join("; ")}</div>
      ) : null}
      <div className="flex flex-wrap gap-1 border-t border-border/60 pt-3">
        <Button asChild size="sm" variant="secondary">
          <Link href={d.productId ? `/products/${d.productId}` : `/supplier-match?item=${encodeURIComponent(l.legacyItemId ?? l.listingId)}`}>
            <ScanSearch /> Analyse
          </Link>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a href={d.supplier?.url ?? amazonSearch} target="_blank" rel="noopener noreferrer">
            <Search /> Amazon
          </a>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a href={l.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink /> eBay
          </a>
        </Button>
        {d.productId ? (
          <Button asChild size="sm" variant="ghost">
            <Link href={`/competitors?product=${d.productId}`}>
              <Users /> Competitors
            </Link>
          </Button>
        ) : null}
        {d.productId ? <QuickSaveButton productId={d.productId} /> : null}
        <Button asChild size="sm" variant="ghost">
          <Link href={`/supplier-match?item=${encodeURIComponent(l.legacyItemId ?? l.listingId)}`}>
            <Shuffle /> Find similar
          </Link>
        </Button>
      </div>
    </Card>
  );
}

function ProductResult({ d, currency }: { d: ProductCardData; currency: string }) {
  const marginTone = d.marginPct === null ? "text-muted-foreground" : d.marginPct >= 15 ? "text-good" : d.marginPct >= 0 ? "text-ok" : "text-bad";
  return (
    <Card className="gap-3.5 px-3.5 py-3.5 transition-colors hover:border-border-strong sm:px-4 sm:py-4">
      <div className="flex gap-3">
        <div className="size-16 shrink-0 sm:size-20">
          <ProductImage src={d.imageUrl} alt="" size={80} className="size-16 rounded-md border border-border/60 bg-surface-2 object-contain sm:size-20" />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <Link href={`/products/${d.productId}`} className="line-clamp-2 text-sm leading-snug font-medium hover:underline">
            {d.title}
          </Link>
          <div className="flex flex-wrap items-center gap-1.5">
            {d.decision ? (
              <>
                <VerdictChip verdict={DECISION_LABELS[d.decision]} tone={DECISION_TONE[d.decision]} />
                {d.strength ? <span className="text-[11px] text-muted-foreground">{STRENGTH_LABELS[d.strength]}</span> : null}
              </>
            ) : (
              <span className="text-[11px] text-muted-foreground">Decision on the product page</span>
            )}
            {d.asin ? <Badge variant="outline" className="font-mono">{d.asin}</Badge> : null}
            {d.isDemo ? <SourceBadge source="demo" /> : null}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="label-caps text-[9.5px]">Opportunity</div>
          <ScoreNumber score={d.opportunity} className="font-mono text-2xl" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-md border border-border/60 bg-surface-1/50 p-2.5 min-[420px]:grid-cols-3">
        <Fact label="Amazon price" value={formatMoney(d.sourcePrice, currency)} />
        <Fact label="eBay median" value={formatMoney(d.medianPrice, currency)} />
        <Fact label="Match confidence" value={<MatchBadge score={d.matchConfidence} showLabel={false} />} />
        <Fact label="Matched competitors" value={d.competitors} />
        <Fact label="Unique sellers" value={d.uniqueSellers} />
        <Fact label="Last sold" value={d.lastSoldAt ? new Date(d.lastSoldAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"} />
        <Fact label="Break-even" value={formatMoney(d.breakEven, currency)} />
        <Fact label="Profit" value={formatMoney(d.profit, currency)} tone={marginTone} />
        <Fact label="Margin" value={d.marginPct === null ? "—" : `${d.marginPct.toFixed(1)}%`} tone={marginTone} />
      </div>
      <SalesStrip windows={d.productSales.windows} source={d.productSales.source} label="Matched sales" />
      <div className="flex flex-wrap gap-1 border-t border-border/60 pt-3">
        <Button asChild size="sm" variant="secondary">
          <Link href={`/products/${d.productId}`}>
            <ScanSearch /> Analyse
          </Link>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <Link href={`/competitors?product=${d.productId}`}>
            <Users /> Competitors
          </Link>
        </Button>
        <QuickSaveButton productId={d.productId} />
      </div>
    </Card>
  );
}
