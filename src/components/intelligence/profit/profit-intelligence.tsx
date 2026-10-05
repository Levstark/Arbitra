"use client";

import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/domain/format";
import type { FeeSettings } from "@/lib/domain/settings";
import { computeProfitIntelligence, DEFAULT_VOLUMES, PAYMENT_FEES_NOTE, SCENARIO_LABEL, sensitivity, volumeScenarios, type ProfitIntelInput, type SensitivityTable } from "@/lib/intelligence/profit-intel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Note } from "@/components/intelligence/shared";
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
  | "customVolume";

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
}

/**
 * Profit Intelligence: net and risk-adjusted profit, break-even and minimum viable price,
 * plus clearly-labelled what-if scenarios. Keeps the ids the Playwright suite relies on
 * (#pc-supplierPrice, #pc-salePrice, #pc-otherCosts, #pc-supplierShipping and #profit).
 */
export function ProfitIntelligence({ currency, fees, minProfit, minMarginPct, initial }: { currency: string; fees: FeeSettings; minProfit: number; minMarginPct: number; initial: ProfitIntelligenceInitial }) {
  const [f, setF] = useState<Record<Field, string>>({
    supplierPrice: initial.supplierPrice?.toFixed(2) ?? "",
    supplierShipping: (initial.supplierShipping ?? 0).toFixed(2),
    salePrice: initial.salePrice?.toFixed(2) ?? "",
    postageCharged: "0.00",
    shippingCost: (initial.shippingCost ?? 0).toFixed(2),
    packagingCost: "0.00",
    otherCosts: (initial.otherCosts ?? fees.otherCostsPerOrder ?? 0).toFixed(2),
    adRatePct: String(fees.promotedListingPct ?? 0),
    returnRatePct: "0",
    returnCost: "",
    paymentCostPct: "0",
    supplierChangePct: "0",
    customVolume: "20",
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
  const custom = num(f.customVolume);
  const volumes = useMemo(() => volumeScenarios(pi, [...DEFAULT_VOLUMES, ...(custom && custom > 0 && !DEFAULT_VOLUMES.includes(custom) ? [custom] : [])]), [pi, custom]);
  const sens = useMemo(() => sensitivity(input), [input]);
  const m = (v: number | null) => (v === null ? "—" : formatMoney(v, currency));

  const field = (k: Field, label: string, opts: { id?: string; step?: string; hint?: string } = {}) => (
    <div className="space-y-1">
      <Label htmlFor={opts.id ?? `pi-${k}`} className="text-xs">{label}</Label>
      <Input id={opts.id ?? `pi-${k}`} type="number" inputMode="decimal" step={opts.step ?? "0.01"} value={f[k]} onChange={set(k)} />
      {opts.hint ? <p className="text-[11px] text-muted-foreground">{opts.hint}</p> : null}
    </div>
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Inputs</CardTitle>
          <CardDescription>Fees use your settings ({fees.finalValueFeePct}% final value + {fees.regulatoryFeePct}% regulatory + per-order fee{fees.vatRegistered ? ", VAT registered" : ", plus VAT on fees"}).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Costs</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {field("supplierPrice", "Supplier cost", { id: "pc-supplierPrice" })}
              {field("supplierShipping", "Supplier delivery", { id: "pc-supplierShipping" })}
              {field("packagingCost", "Packaging")}
              {field("otherCosts", "Other costs per order", { id: "pc-otherCosts" })}
            </div>
          </div>
          <div className="space-y-2">
            <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Selling</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {field("salePrice", "Sale price", { id: "pc-salePrice" })}
              {field("postageCharged", "Postage charged to buyer", { hint: "0 = free postage" })}
              {field("shippingCost", "Your postage cost", { hint: "Usually 0 when dropshipping" })}
              {field("supplierChangePct", "Supplier price change %", { step: "1", hint: "What-if, e.g. 10 for +10%" })}
            </div>
          </div>
          <div className="space-y-2">
            <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Fees, ads &amp; returns</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {field("adRatePct", "Promoted listing ad rate %", { step: "0.1" })}
              {field("paymentCostPct", "Extra payment costs %", { step: "0.1" })}
              {field("returnRatePct", "Expected return rate %", { step: "1" })}
              {field("returnCost", "Cost per return", { hint: "Blank = your postage + packaging (an assumption)" })}
            </div>
            <p className="text-[11px] text-muted-foreground">{PAYMENT_FEES_NOTE}</p>
          </div>
        </CardContent>
      </Card>

      <Card id="profit">
        <CardHeader>
          <CardTitle>Profit intelligence</CardTitle>
          <CardDescription>Per order. Estimates only — check your actual eBay category fee and promotions before pricing.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Result label="Estimated profit" value={m(pi.estimatedNetProfit)} tone={pi.estimatedNetProfit === null ? null : pi.estimatedNetProfit >= minProfit ? "good" : pi.estimatedNetProfit < 0 ? "bad" : "warn"} />
            <Result label="Risk-adjusted profit" value={m(pi.riskAdjustedProfit)} />
            <Result label="Margin" value={pi.marginPct === null ? "—" : `${pi.marginPct.toFixed(1)}%`} />
            <Result label="ROI" value={pi.roiPct === null ? "—" : `${pi.roiPct.toFixed(0)}%`} />
            <Result label="Gross profit" value={m(pi.grossProfit)} />
            <Result label="Total fees" value={m(pi.fees?.totalFees ?? null)} />
            <Result label="Break-even price" value={m(pi.breakEvenPrice)} />
            <Result label="Minimum viable price" value={m(pi.minimumViablePrice)} />
          </div>
          {pi.warnings.length ? (
            <ul className="space-y-1 text-sm">
              {pi.warnings.map((w) => (
                <li key={w.code} className={w.severity === "critical" ? "text-bad" : w.severity === "warning" ? "text-warn" : "text-muted-foreground"}>• {w.message}</li>
              ))}
            </ul>
          ) : null}
          <details>
            <summary className="cursor-pointer text-xs font-medium text-primary select-none">Assumptions &amp; how risk-adjusted profit works</summary>
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              <li>• {pi.riskAdjustedNote}</li>
              {pi.assumptions.map((a) => (
                <li key={a}>• {a}</li>
              ))}
            </ul>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Scenarios</CardTitle>
          <CardDescription>{SCENARIO_LABEL}. Volumes are inputs you choose — Arbitra doesn&apos;t predict sales.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="pi-customVolume" className="text-xs">Custom sales per day</Label>
              <Input id="pi-customVolume" type="number" min={0} step="1" className="w-32" value={f.customVolume} onChange={set("customVolume")} />
            </div>
          </div>
          <div className="overflow-x-auto">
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
                    <TableCell className="tabular">{v.salesPerDay}</TableCell>
                    <TableCell className="text-right tabular">{m(v.daily.net)}</TableCell>
                    <TableCell className="text-right tabular">{m(v.weekly.net)}</TableCell>
                    <TableCell className="text-right tabular">{m(v.monthly.net)}</TableCell>
                    <TableCell className="text-right tabular">{m(v.monthly.riskAdjusted)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Tabs defaultValue="supplierPrice">
            <TabsList>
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
        </CardContent>
      </Card>
    </div>
  );
}

function Result({ label, value, tone }: { label: string; value: string; tone?: "good" | "warn" | "bad" | null }) {
  return (
    <div className="space-y-0.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-lg font-semibold tabular", tone === "good" && "text-good", tone === "warn" && "text-warn", tone === "bad" && "text-bad")}>{value}</div>
    </div>
  );
}

function SensitivityView({ t, currency }: { t: SensitivityTable; currency: string }) {
  const m = (v: number | null) => (v === null ? "—" : formatMoney(v, currency));
  const d = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${formatMoney(v, currency)}`);
  return (
    <div className="overflow-x-auto">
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
            <TableRow key={r.key} className={r.isBase ? "bg-muted/40" : undefined}>
              <TableCell>{r.label}</TableCell>
              <TableCell className="text-right tabular">{m(r.netProfit)}</TableCell>
              <TableCell className="text-right tabular">{r.marginPct === null ? "—" : `${r.marginPct.toFixed(1)}%`}</TableCell>
              <TableCell className="text-right tabular">{m(r.riskAdjustedProfit)}</TableCell>
              <TableCell className="text-right tabular">{r.isBase ? "base" : d(r.deltaNet)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
