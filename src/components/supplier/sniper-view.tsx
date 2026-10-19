import Link from "next/link";
import { AlertTriangle, ArrowRightLeft, Crosshair, ExternalLink, FilePlus2, PackageSearch, Store } from "lucide-react";
import { OFFER_CLASS_LABELS, OFFER_ORIGIN_LABELS, type ComparisonRow, type RankedOffer } from "@/lib/supplier/sniper";
import type { SniperView } from "@/lib/services/supplier/sniper-service";
import { DECISION_LABELS, DECISION_TONE, decisionFromVerdict } from "@/lib/analyst/decision";
import type { AnalystVerdict } from "@/lib/analyst/types";
import { formatMoney } from "@/lib/domain/format";
import { Panel } from "@/components/system/panel";
import { VerdictChip } from "@/components/system/verdict";
import { Button } from "@/components/ui/button";
import { ProductImage } from "@/components/product/product-image";
import { cn } from "@/lib/utils";

const STATUS_TONE = { match: "good", partial: "warn", mismatch: "bad", unknown: "muted" } as const;
const STATUS_LABEL = { match: "MATCH", partial: "PARTIAL", mismatch: "DIFFERENT", unknown: "NOT STATED" } as const;
const CLASS_TONE = { IDENTICAL: "good", LIKELY_SAME: "info", SUBSTITUTE: "warn", DIFFERENT: "bad" } as const;
const STOCK_LABEL = { in_stock: "In stock", low_stock: "Low stock", out_of_stock: "Out of stock", unknown: "Stock not shown" } as const;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function SniperResultView({ view, selected }: { view: SniperView; selected: string | null }) {
  const { target, result } = view;
  const cur = target.currency;
  const m = (v: number | null | undefined) => formatMoney(v ?? null, cur);
  const decision = decisionFromVerdict(view.decision as AnalystVerdict);
  const compare = result.sources.find((r) => r.offer.id === selected) ?? result.substitutes.find((r) => r.offer.id === selected) ?? result.best;
  const rec = result.recommendation;
  return (
    <div className="space-y-4" data-testid="sniper-result">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel label="eBay product" icon={Crosshair} title="What sells — the target" tone="core">
          <div className="flex gap-3">
            <div className="size-20 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-surface-1 p-1">
              <ProductImage src={target.imageUrl} alt="" size={80} className="size-full rounded object-contain" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Link href={`/products/${view.productId}`} className="line-clamp-2 text-sm font-semibold hover:underline">{target.title}</Link>
              <VerdictChip verdict={DECISION_LABELS[decision]} tone={DECISION_TONE[decision]} />
              <p className="text-xs text-muted-foreground">
                {[target.brand && `Brand ${target.brand}`, (target.model ?? target.mpn) && `Model ${target.model ?? target.mpn}`, target.gtin && `EAN ${target.gtin}`].filter(Boolean).join(" · ") || "Brand, model and barcode not captured"}
              </p>
            </div>
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center" data-testid="sniper-market">
            <div className="rounded-md border border-border bg-surface-1 px-2 py-1.5"><dt className="label-caps text-[9.5px]">Buyers paid</dt><dd className="font-mono text-sm font-semibold tabular">{m(target.typicalSold)}</dd></div>
            <div className="rounded-md border border-border bg-surface-1 px-2 py-1.5"><dt className="label-caps text-[9.5px]">Lowest asking</dt><dd className="font-mono text-sm font-semibold tabular">{m(target.lowestAsking)}</dd></div>
            <div className="rounded-md border border-border bg-surface-1 px-2 py-1.5"><dt className="label-caps text-[9.5px]">Sellers</dt><dd className="font-mono text-sm font-semibold tabular">{target.competitors ?? "—"}</dd></div>
          </dl>
          {view.competitors.length ? (
            <details className="mt-2">
              <summary className="min-h-11 cursor-pointer py-2 text-xs text-core">Matched competitor listings ({view.competitors.length})</summary>
              <ul className="divide-y divide-border/60 text-xs">
                {view.competitors.map((c, i) => (
                  <li key={`${c.itemId ?? i}`} className="flex flex-wrap justify-between gap-x-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate">{c.seller ?? "Seller not shown"} · {c.title}</span>
                    <span className="font-mono tabular">{m(c.price)}{c.postage === null ? " + postage not shown" : c.postage ? ` + ${m(c.postage)}` : " free postage"}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </Panel>

        <Panel label="Recommended selling price" icon={PackageSearch} title={rec.price !== null ? m(rec.price) : "Not enough to price safely"} tone={rec.aboveMarket ? "warn" : rec.price !== null ? "good" : undefined}>
          <p className="text-sm text-muted-foreground" data-testid="sniper-recommendation">{rec.explanation}</p>
          <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
            <div><dt className="inline text-muted-foreground">Break-even </dt><dd className="inline font-mono tabular">{m(rec.breakEven)}</dd></div>
            <div><dt className="inline text-muted-foreground">Your minimum </dt><dd className="inline font-mono tabular">{m(rec.floor)}</dd></div>
            <div><dt className="inline text-muted-foreground">Rules </dt><dd className="inline">{m(view.settings.minProfit)} profit · {view.settings.minMarginPct}% margin</dd></div>
          </dl>
          {!view.settings.postageSet ? <p className="mt-2 text-xs text-warn">Your postage cost isn&apos;t set — <Link href="/settings#research" className="underline">set it in Settings</Link> so profit includes it.</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild><Link href={`/studio/listing?product=${view.productId}`} data-testid="sniper-create-listing"><FilePlus2 /> Create listing draft</Link></Button>
            <Button asChild variant="outline"><Link href={`/products/${view.productId}`}>Product page</Link></Button>
          </div>
          {result.limitations.length ? <ul className="mt-3 space-y-1 text-xs text-muted-foreground">{result.limitations.map((l) => <li key={l} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />{l}</li>)}</ul> : null}
        </Panel>
      </div>

      {compare ? <Comparison r={compare} view={view} /> : null}

      <Panel label="Supplier Finder" icon={Store} title={`${result.sources.length} source${result.sources.length === 1 ? "" : "s"} for this product`} meta={<span>{view.offersConsidered} supplier offer{view.offersConsidered === 1 ? "" : "s"} checked</span>}>
        {result.sources.length ? (
          <ul className="space-y-2" data-testid="sniper-sources">
            {result.sources.map((r) => <OfferRow key={r.offer.id} r={r} cur={cur} productId={view.productId} active={compare?.offer.id === r.offer.id} />)}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No supplier offer has enough identifier or attribute evidence to be this product. Add one below.</p>
        )}
        <AddOffers />
      </Panel>

      <Panel label="Product Substitution" icon={ArrowRightLeft} title={result.substitutes.length ? `${result.substitutes.length} cheaper alternative${result.substitutes.length === 1 ? "" : "s"}` : "No cheaper alternatives found"} tone={result.substitutes.length ? "warn" : undefined}>
        <p className="mb-2 text-xs text-muted-foreground">
          <b className="text-warn">A substitute is a different product.</b> List it as itself — never as the original — and check every difference below before buying.
        </p>
        {result.substitutes.length ? (
          <ul className="space-y-2" data-testid="sniper-substitutes">
            {result.substitutes.map((r) => (
              <li key={r.offer.id} className="rounded-md border border-warn/30 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="min-w-0 flex-1 break-words font-medium">{r.offer.title}</span>
                  <VerdictChip verdict={`${r.match.score}% similar`} tone="warn" />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.offer.supplier} · delivered {m(r.economics.deliveredCost)}
                  {r.saving !== null ? <> · <b className="text-good">saves {m(r.saving)}</b> per unit</> : null}
                  {r.economics.marginPct !== null ? <> · margin {Math.round(r.economics.marginPct)}%</> : null}
                </p>
                {r.match.differences.length ? <p className="mt-1 text-xs text-warn">Differences: {r.match.differences.slice(0, 4).join("; ")}</p> : <p className="mt-1 text-xs text-warn">Differences not stated — confirm the specification.</p>}
                <Link href={`/sniper?product=${view.productId}&offer=${r.offer.id}`} className="mt-1 inline-flex min-h-11 items-center text-xs text-core underline">Compare side by side</Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">None of your supplier offers is a cheaper alternative. Import a wholesaler price list to widen the search.</p>
        )}
      </Panel>
    </div>
  );
}

function OfferRow({ r, cur, productId, active }: { r: RankedOffer; cur: string; productId: string; active: boolean }) {
  const o = r.offer;
  const m = (v: number | null | undefined) => formatMoney(v ?? null, cur);
  return (
    <li className={cn("rounded-md border px-3 py-2 text-sm", active ? "border-core/60 bg-core/5" : "border-border")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="min-w-0 flex-1 break-words font-medium">{o.supplier} · {o.title}</span>
        <VerdictChip verdict={OFFER_CLASS_LABELS[r.cls]} tone={CLASS_TONE[r.cls]} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Delivered <b className="font-mono text-foreground tabular">{m(r.economics.deliveredCost)}</b>
        {r.economics.profit !== null ? <> · profit <b className={cn("font-mono tabular", r.economics.profit < 0 ? "text-bad" : "text-good")}>{m(r.economics.profit)}</b></> : null}
        {" · "}{STOCK_LABEL[o.stock]}
        {o.deliveryDaysMax !== null ? ` · ≤${o.deliveryDaysMax} days` : ""}
        {o.moq ? ` · MOQ ${o.moq}` : ""}
        {o.supplierType ? ` · ${o.supplierType}` : ""}
        {o.dropship !== null ? ` · dropship ${o.dropship ? "yes" : "no"}` : ""}
      </p>
      <p className="text-[11px] text-subtle">{OFFER_ORIGIN_LABELS[o.origin]} · seen {day(o.observedAt)} · not verified by Arbitra</p>
      {!active ? <Link href={`/sniper?product=${productId}&offer=${o.id}`} className="inline-flex min-h-11 items-center text-xs text-core underline">Compare side by side</Link> : null}
    </li>
  );
}

function Comparison({ r, view }: { r: RankedOffer; view: SniperView }) {
  const t = view.target;
  const cur = t.currency;
  const m = (v: number | null | undefined) => formatMoney(v ?? null, cur);
  const econ: Array<[string, string, string]> = [
    ["Price", `${m(t.typicalSold)} buyers paid · ${m(t.lowestAsking)} lowest asking`, formatMoney(r.offer.price, r.offer.currency)],
    ["Delivery", "—", r.offer.postage === null ? "Not shown" : formatMoney(r.offer.postage, r.offer.currency)],
    ["Delivered cost", "—", m(r.economics.deliveredCost)],
    ["Estimated profit", r.economics.salePrice !== null ? `at ${m(r.economics.salePrice)}` : "—", r.economics.profit === null ? "Not calculated" : m(r.economics.profit)],
    ["Margin · return on cost", "—", r.economics.marginPct === null ? "—" : `${r.economics.marginPct.toFixed(1)}% · ${r.economics.roiPct?.toFixed(1)}%`],
  ];
  return (
    <Panel label="Side by side" icon={ArrowRightLeft} title={OFFER_CLASS_LABELS[r.cls]} meta={<span>{r.match.score}% match</span>} tone={r.cls === "IDENTICAL" ? "good" : r.cls === "SUBSTITUTE" ? "warn" : undefined}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="size-14 shrink-0 overflow-hidden rounded border border-border/60 bg-surface-1 p-1"><ProductImage src={t.imageUrl} alt="eBay product" size={56} className="size-full object-contain" /></div>
        <ArrowRightLeft className="size-4 text-muted-foreground" aria-hidden />
        <div className="size-14 shrink-0 overflow-hidden rounded border border-border/60 bg-surface-1 p-1"><ProductImage src={r.offer.imageUrl} alt="Supplier product" size={56} className="size-full object-contain" /></div>
        <div className="min-w-0 flex-1 text-xs text-muted-foreground">
          <span className="block break-words text-sm text-foreground">{r.offer.title}</span>
          {r.offer.supplier} · {OFFER_ORIGIN_LABELS[r.offer.origin]} · {day(r.offer.observedAt)}
          {r.offer.url ? <> · <a href={r.offer.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-core underline">supplier page <ExternalLink className="size-3" aria-hidden /></a></> : null}
        </div>
      </div>
      <table className="w-full table-fixed text-xs" data-testid="sniper-comparison">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="w-[26%] py-1 font-medium">Attribute</th>
            <th className="w-[30%] py-1 font-medium">eBay product</th>
            <th className="w-[30%] py-1 font-medium">Supplier</th>
            <th className="w-[14%] py-1 font-medium"><span className="sr-only">Status</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          <tr><td className="py-1.5 align-top">Title</td><td className="py-1.5 align-top break-words">{t.title}</td><td className="py-1.5 align-top break-words">{r.offer.title}</td><td /></tr>
          {r.comparison.map((row: ComparisonRow) => (
            <tr key={row.key}>
              <td className="py-1.5 align-top">{row.label}</td>
              <td className="py-1.5 align-top break-words">{row.ebay ?? <span className="text-subtle">not stated</span>}</td>
              <td className="py-1.5 align-top break-words">{row.supplier ?? <span className="text-subtle">not stated</span>}</td>
              <td className="py-1.5 align-top"><VerdictChip verdict={STATUS_LABEL[row.status]} tone={STATUS_TONE[row.status]} className="text-[9px]" /></td>
            </tr>
          ))}
          {econ.map(([k, a, b]) => (
            <tr key={k}><td className="py-1.5 align-top">{k}</td><td className="py-1.5 align-top break-words font-mono tabular">{a}</td><td className="py-1.5 align-top break-words font-mono tabular">{b}</td><td /></tr>
          ))}
        </tbody>
      </table>
      {r.economics.limitations.length ? <ul className="mt-2 space-y-0.5 text-xs text-warn" data-testid="sniper-limitations">{r.economics.limitations.map((l) => <li key={l}>{l}</li>)}</ul> : null}
      {r.cls !== "IDENTICAL" ? <p className="mt-2 text-xs text-muted-foreground">Not confirmed identical: {r.cls === "SUBSTITUTE" ? "it differs from the eBay product — list it as itself." : "no barcode or model match — confirm the model before buying."}</p> : null}
    </Panel>
  );
}

function AddOffers() {
  return (
    <div className="mt-3 rounded-md border border-border bg-surface-1 p-3 text-xs text-muted-foreground" data-testid="sniper-add-offers">
      <p className="font-medium text-foreground">Add supplier offers</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        <li><Link href="/companion" className="text-core underline">Capture a supplier product page</Link> with the Browser Companion (price, delivery and stock as shown).</li>
        <li><Link href="/data?tab=supplier" className="text-core underline">Import a wholesaler / distributor price list</Link> (CSV or Excel). Optional columns: EAN, Model, MPN, MOQ, Supplier type, Dropship, Material.</li>
      </ul>
      <p className="mt-1">Supplier offers are your observations. Arbitra never marks a supplier as verified.</p>
    </div>
  );
}
