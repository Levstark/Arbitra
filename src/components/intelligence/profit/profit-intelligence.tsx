"use client";

import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/domain/format";
import type { FeeSettings } from "@/lib/domain/settings";
import { computeProfitIntelligence, DEFAULT_VOLUMES, PAYMENT_FEES_NOTE, SCENARIO_LABEL, sensitivity, volumeScenarios, type ProfitIntelInput, type SensitivityTable } from "@/lib/intelligence/profit-intel";
import { GitBranch, PoundSterling, SlidersHorizontal } from "lucide-react";
import { Panel } from "@/components/system/panel";
import { StatusDot } from "@/components/system/status";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Note } from "@/components/intelligence/shared";
import { FxConverter } from "@/components/external/fx-converter";
import { cn } from "@/lib/utils";

type Field =
  | "supplierPrice"
  | "supplierShipping"
  | "salePrice"
  | "postageCharged"
  | "shippingCost"
  | "packagingCost"
  | "otherCosts"
  | "adRatePct"
  | "returnRatePct"
  | "returnCost"
  | "paymentCostPct"
  | "supplierChangePct"
  | "customVolume"
  | "targetMargin"
  | "targetProfit";

const num = (s: string): number | null => {
  if (s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export interface ProfitIntelligenceInitial {
  supplierPrice: number | null;
  supplierShipping: number | null;
  salePrice: number | null;
  shippingCost?: number | null;
  otherCosts?: number | null;
  /** Where the sale price came from (e.g. "Average sold price for a search (ESTIMATE)"). */
  salePriceNote?: string;
}

/**
 * Profit Intelligence: net and risk-adjusted profit, break-even and minimum viable price,
 * plus clearly-labelled what-if scenarios. Keeps the ids the Playwright suite relies on
 * (#pc-supplierPrice, #pc-salePrice, #pc-otherCosts, #pc-supplierShipping and #profit).
 */
export function ProfitIntelligence({ currency, fees, minProfit, minMarginPct, initial }: { currency: string; fees: FeeSettings; minProfit: number; minMarginPct: number; initial: ProfitIntelligenceInitial }) {
  const [f, setF] = useState<Record<Field, string>>({
    supplierPrice: initial.supplierPrice?.toFixed(2) ?? "",
    supplierShipping: initial.supplierShipping?.toFixed(2) ?? "",
    salePrice: initial.salePrice?.toFixed(2) ?? "",
    postageCharged: "0.00",
    shippingCost: initial.shippingCost === null || initial.shippingCost === undefined ? "" : initial.shippingCost.toFixed(2),
    packagingCost: "0.00",
    otherCosts: (initial.otherCosts ?? fees.otherCostsPerOrder ?? 0).toFixed(2),
    adRatePct: String(fees.promotedListingPct ?? 0),
    returnRatePct: "0",
    returnCost: "",
    paymentCostPct: "0",
    supplierChangePct: "0",
    customVolume: "20",
    targetMargin: String(minMarginPct),
    targetProfit: String(minProfit),
  });
  const set = (k: Field) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const input: ProfitIntelInput = useMemo(
    () => ({
      supplierCost: num(f.supplierPrice),
      supplierShipping: num(f.supplierShipping),
      salePrice: num(f.salePrice),
      postageCharged: num(f.postageCharged),
      ownPostageCost: num(f.shippingCost),
      packagingCost: num(f.packagingCost),
      otherCosts: num(f.otherCosts),
      fees,
      adRatePct: num(f.adRatePct),
      returnRatePct: num(f.returnRatePct),
      returnCostPerReturn: num(f.returnCost),
      paymentCostPct: num(f.paymentCostPct),
      supplierPriceChangePct: num(f.supplierChangePct),
      minProfit,
      minMarginPct,
      currency,
    }),
    [f, fees, minProfit, minMarginPct, currency],
  );
  const pi = useMemo(() => computeProfitIntelligence(input), [input]);
  const targetMargin = num(f.targetMargin);
  const targetProfit = num(f.targetProfit);
  const validTargets = targetMargin !== null && targetMargin >= 0 && targetMargin < 100 && targetProfit !== null && targetProfit >= 0;
  const target = useMemo(() => computeProfitIntelligence({ ...input, minMarginPct: targetMargin, minProfit: targetProfit }), [input, targetMargin, targetProfit]);
  const targetReady = validTargets && target.excludes.length === 0 && target.inputs.supplierCost !== null;
  const custom = num(f.customVolume);
  const volumes = useMemo(() => volumeScenarios(pi, [...DEFAULT_VOLUMES, ...(custom && custom > 0 && !DEFAULT_VOLUMES.includes(custom) ? [custom] : [])]), [pi, custom]);
  const sens = useMemo(() => sensitivity(input), [input]);
  const m = (v: number | null) => (v === null ? "—" : formatMoney(v, currency));

  const field = (k: Field, label: string, opts: { id?: string; step?: string; hint?: string } = {}) => (
    <div className="space-y-1">
      <Label htmlFor={opts.id ?? `pi-${k}`} className="text-[11px] leading-tight text-muted-foreground">{label}</Label>
      <Input id={opts.id ?? `pi-${k}`} type="number" inputMode="decimal" step={opts.step ?? "0.01"} className="font-mono" value={f[k]} onChange={set(k)} />
      {opts.hint ? <p className="text-[11px] text-muted-foreground">{opts.hint}</p> : null}
    </div>
  );

  const net = pi.estimatedNetProfit;
  const meetsProfit = net !== null && net >= minProfit;
  const meetsMargin = pi.marginPct !== null && pi.marginPct >= minMarginPct;
  const status: "good" | "warn" | "bad" | "idle" = net === null ? "idle" : net < 0 ? "bad" : meetsProfit && meetsMargin ? "good" : "warn";

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
        <Panel label="Inputs" title="Costs, price, fees and returns" icon={SlidersHorizontal}>
          <p className="mb-4 text-xs text-muted-foreground">
            Fees use your settings ({fees.finalValueFeePct}% final value + {fees.regulatoryFeePct}% regulatory + per-order fee{fees.vatRegistered ? ", VAT registered" : ", plus VAT on fees"}).
          </p>
          <div className="space-y-5">
            <fieldset className="space-y-2">
              <legend className="label-caps mb-2">Costs</legend>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {field("supplierPrice", "Supplier cost", { id: "pc-supplierPrice" })}
                {field("supplierShipping", "Supplier delivery", { id: "pc-supplierShipping", hint: "Enter 0 only when delivery is confirmed free" })}
                {field("packagingCost", "Packaging")}
                {field("otherCosts", "Other costs per order", { id: "pc-otherCosts" })}
              </div>
              <details className="group rounded-md border border-border/60 px-3 py-2" data-testid="fx-details">
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">Supplier price in another currency? Convert it at a dated reference rate</summary>
                <div className="pt-2">
                  <FxConverter currency={currency} onUse={(v) => setF((x) => ({ ...x, supplierPrice: v.toFixed(2) }))} />
                </div>
              </details>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="label-caps mb-2">Selling</legend>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {field("salePrice", "Sale price", { id: "pc-salePrice", hint: initial.salePriceNote })}
                {field("postageCharged", "Postage charged to buyer", { hint: "0 = free postage" })}
                {field("shippingCost", "Your postage cost", { hint: f.shippingCost.trim() === "" ? "Not set — profit excludes it (set it once in Settings)" : "What you pay to post one order" })}
                {field("supplierChangePct", "Supplier price change %", { step: "1", hint: "What-if, e.g. 10 for +10%" })}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="label-caps mb-2">Fees, ads &amp; returns</legend>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {field("adRatePct", "Promoted listing ad rate %", { step: "0.1" })}
                {field("paymentCostPct", "Extra payment costs %", { step: "0.1" })}
                {field("returnRatePct", "Expected return rate %", { step: "1" })}
                {field("returnCost", "Cost per return", { hint: "Blank = your postage + packaging (an assumption)" })}
              </div>
              <p className="text-[11px] text-muted-foreground">{PAYMENT_FEES_NOTE}</p>
            </fieldset>
          </div>
        </Panel>

        <Panel id="profit" label="Profit intelligence" title="Per order" icon={PoundSterling} tone={status === "idle" ? undefined : status} className="lg:sticky lg:top-20 lg:self-start" meta={<StatusDot tone={status} label={status === "good" ? "Meets your minimums" : status === "bad" ? "Loss-making" : status === "warn" ? "Below your minimums" : "Needs a cost and a price"} showLabel />}>
          <p className="mb-3 text-xs text-muted-foreground">Estimates only — check your actual eBay category fee and promotions before pricing.</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3" aria-live="polite">
            <Result label="Estimated profit" value={m(pi.estimatedNetProfit)} tone={pi.estimatedNetProfit === null ? null : pi.estimatedNetProfit >= minProfit ? "good" : pi.estimatedNetProfit < 0 ? "bad" : "warn"} big />
            <Result label="Risk-adjusted profit" value={m(pi.riskAdjustedProfit)} big />
            <Result label="Margin" value={pi.marginPct === null ? "—" : `${pi.marginPct.toFixed(1)}%`} tone={pi.marginPct === null ? null : meetsMargin ? "good" : "warn"} />
            <Result label="Return on cost" value={pi.roiPct === null ? "—" : `${pi.roiPct.toFixed(0)}%`} />
            <Result label="Total revenue" value={m(pi.saleRevenue)} />
            <Result label="Total deductions" value={m(pi.saleRevenue !== null && pi.estimatedNetProfit !== null ? pi.saleRevenue - pi.estimatedNetProfit : null)} />
            <Result label="Gross profit" value={m(pi.grossProfit)} />
            <Result label="Total fees" value={m(pi.fees?.totalFees ?? null)} />
            <Result label="Break-even price" value={m(pi.breakEvenPrice)} />
            <Result label="Minimum viable price" value={m(pi.minimumViablePrice)} />
          </div>
          <p className="mt-3 border-t border-border/60 pt-2 font-mono text-[10.5px] text-subtle">
            Your minimums: {formatMoney(minProfit, currency)} profit · {minMarginPct}% margin (Settings)
          </p>
          <p className="mt-3 text-xs text-muted-foreground">Net profit is before income tax. Margin = net profit ÷ revenue. Return on cost = net profit ÷ product, delivery, postage, packaging and other costs. Markup is the price uplift over a cost basis; it is not margin. Total deductions include configured costs, fees and net VAT.</p>
          {pi.excludes.length > 0 && <p role="status" className="mt-2 text-sm text-warn">Estimate excludes: {pi.excludes.join(', ')}. Enter the missing costs before relying on a target price.</p>}
          {pi.warnings.length ? (
            <ul className="mt-3 space-y-1 text-sm">
              {pi.warnings.map((w) => (
                <li key={w.code} className={w.severity === "critical" ? "text-bad" : w.severity === "warning" ? "text-warn" : "text-muted-foreground"}>• {w.message}</li>
              ))}
            </ul>
          ) : null}
          <details className="mt-3">
            <summary className="cursor-pointer font-mono text-[10.5px] tracking-[0.08em] text-core uppercase select-none">Assumptions &amp; how risk-adjusted profit works</summary>
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              <li>• {pi.riskAdjustedNote}</li>
              {pi.assumptions.map((a) => (
                <li key={a}>• {a}</li>
              ))}
            </ul>
          </details>
        </Panel>
      </div>

      <Panel label="Pricing targets" title="Find a price for your target margin" data-testid="pricing-targets">
        <p className="mb-3 text-xs text-muted-foreground">What-if targets for this calculation only — saved settings and live listings are unchanged. Prices use the same fee, VAT, advertising and extra payment costs as the calculation above. Return reserves are shown separately in risk-adjusted profit.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("targetMargin", "Target net margin %", {step:"0.1"})}
          {field("targetProfit", "Target net profit before income tax")}
        </div>
        {!validTargets ? <p role="status" className="mt-3 text-sm text-warn">Enter a margin from 0 up to (but not including) 100%, and a non-negative target profit.</p> : !targetReady ? <p role="status" className="mt-3 text-sm text-warn">Enter supplier price, supplier delivery and your postage cost. Unknown costs are not free.</p> : target.minimumViablePrice === null ? <p role="status" className="mt-3 text-sm text-warn">This target is unreachable with the configured fees and VAT.</p> : <div className="mt-4 grid gap-3 sm:grid-cols-3" aria-live="polite">
          <Result label="Price for target margin" value={m(target.priceForMinMargin)} />
          <Result label="Price for target profit" value={m(target.priceForMinProfit)} />
          <Result label="Price meeting both targets" value={m(target.minimumViablePrice)} />
        </div>}
        <p className="mt-3 text-xs text-muted-foreground">These are item prices; buyer postage is additional. A 20% markup on £10 gives a £12 price and a 16.7% margin before fees. A 20% margin before fees needs £12.50 — actual fee-inclusive targets are calculated above.</p>
      </Panel>

      <Panel label="Scenarios" title="What-if: volume and sensitivity" icon={GitBranch}>
        <p className="mb-3 text-xs text-muted-foreground">{SCENARIO_LABEL}. Volumes are inputs you choose — Arbitra doesn&apos;t predict sales.</p>
        <div className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="pi-customVolume" className="text-[11px] text-muted-foreground">Custom sales per day</Label>
              <Input id="pi-customVolume" type="number" min={0} step="1" inputMode="numeric" className="w-32 font-mono" value={f.customVolume} onChange={set("customVolume")} />
            </div>
          </div>
          <div className="overflow-hidden rounded-md border border-border/70">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Sales / day</TableHead>
                  <TableHead className="text-right">Daily net</TableHead>
                  <TableHead className="text-right">Weekly net</TableHead>
                  <TableHead className="text-right">30-day net</TableHead>
                  <TableHead className="text-right">30-day risk-adjusted</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {volumes.map((v) => (
                  <TableRow key={v.salesPerDay}>
                    <TableCell className="font-mono tabular">{v.salesPerDay}</TableCell>
                    <TableCell className="text-right font-mono tabular">{m(v.daily.net)}</TableCell>
                    <TableCell className="text-right font-mono tabular">{m(v.weekly.net)}</TableCell>
                    <TableCell className="text-right font-mono tabular">{m(v.monthly.net)}</TableCell>
                    <TableCell className="text-right font-mono tabular">{m(v.monthly.riskAdjusted)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Tabs defaultValue="supplierPrice">
            <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
              <TabsTrigger value="supplierPrice">Supplier price</TabsTrigger>
              <TabsTrigger value="salePrice">Sale price</TabsTrigger>
              <TabsTrigger value="returnRate">Return rate</TabsTrigger>
              <TabsTrigger value="adRate">Ad rate</TabsTrigger>
            </TabsList>
            {(["supplierPrice", "salePrice", "returnRate", "adRate"] as const).map((k) => (
              <TabsContent key={k} value={k}>
                <SensitivityView t={sens[k]} currency={currency} />
              </TabsContent>
            ))}
          </Tabs>
          <Note>Every row is a what-if scenario built from your inputs — not a forecast of what will happen.</Note>
        </div>
      </Panel>
    </div>
  );
}

function Result({ label, value, tone, big }: { label: string; value: string; tone?: "good" | "warn" | "bad" | null; big?: boolean }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="label-caps truncate">{label}</div>
      <div className={cn("font-mono font-semibold tracking-tight tabular", big ? "text-2xl" : "text-base", value === "—" && "text-subtle", tone === "good" && "text-good", tone === "warn" && "text-warn", tone === "bad" && "text-bad")}>{value}</div>
    </div>
  );
}

function SensitivityView({ t, currency }: { t: SensitivityTable; currency: string }) {
  const m = (v: number | null) => (v === null ? "—" : formatMoney(v, currency));
  const d = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${formatMoney(v, currency)}`);
  return (
    <div className="overflow-hidden rounded-md border border-border/70">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t.parameterLabel}</TableHead>
            <TableHead className="text-right">Net profit</TableHead>
            <TableHead className="text-right">Margin</TableHead>
            <TableHead className="text-right">Risk-adjusted</TableHead>
            <TableHead className="text-right">Δ net vs base</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {t.rows.map((r) => (
            <TableRow key={r.key} className={r.isBase ? "bg-core/[0.06]" : undefined}>
              <TableCell>{r.label}</TableCell>
              <TableCell className="text-right font-mono tabular">{m(r.netProfit)}</TableCell>
              <TableCell className="text-right tabular">{r.marginPct === null ? "—" : `${r.marginPct.toFixed(1)}%`}</TableCell>
              <TableCell className="text-right font-mono tabular">{m(r.riskAdjustedProfit)}</TableCell>
              <TableCell className="text-right tabular">{r.isBase ? "base" : d(r.deltaNet)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
