"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { calculateProfit, solvePrice } from "@/lib/domain/profit";
import type { FeeSettings } from "@/lib/domain/settings";
import { formatMoney } from "@/lib/domain/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/utils";

type Fields = {
  supplierPrice: string;
  supplierShipping: string;
  salePrice: string;
  postageCharged: string;
  shippingCost: string;
  otherCosts: string;
  feeOverride: string;
  desiredProfit: string;
  desiredMargin: string;
  desiredMarkup: string;
};

const num = (s: string): number | null => {
  if (s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export function ProfitCalculator({
  productId,
  currency,
  fees,
  initial,
  minProfit,
  minMarginPct,
  compact = false,
  salePriceNote,
}: {
  /** Where the prefilled sale price came from, with its certainty. */
  salePriceNote?: string;
  productId?: string;
  currency: string;
  fees: FeeSettings;
  initial: { supplierPrice: number | null; supplierShipping: number | null; salePrice: number | null; shippingCost?: number | null; otherCosts?: number | null };
  minProfit: number;
  minMarginPct: number;
  compact?: boolean;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState<Fields>({
    supplierPrice: initial.supplierPrice?.toFixed(2) ?? "",
    supplierShipping: (initial.supplierShipping ?? 0).toFixed(2),
    salePrice: initial.salePrice?.toFixed(2) ?? "",
    postageCharged: "0.00",
    shippingCost: initial.shippingCost === null || initial.shippingCost === undefined ? "" : initial.shippingCost.toFixed(2),
    otherCosts: (initial.otherCosts ?? fees.otherCostsPerOrder).toFixed(2),
    feeOverride: "",
    desiredProfit: minProfit.toFixed(2),
    desiredMargin: String(minMarginPct),
    desiredMarkup: "40",
  });
  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  const calc = useMemo(() => {
    const supplierPrice = num(f.supplierPrice);
    const salePrice = num(f.salePrice);
    if (supplierPrice === null) return null;
    const base = {
      supplierPrice,
      supplierShipping: num(f.supplierShipping) ?? 0,
      postageCharged: num(f.postageCharged) ?? 0,
      shippingCost: num(f.shippingCost) ?? 0,
      otherCosts: num(f.otherCosts) ?? 0,
      feeOverride: num(f.feeOverride),
      fees,
    };
    return {
      result: salePrice !== null ? calculateProfit({ ...base, salePrice }) : null,
      breakEven: solvePrice(base, { profit: 0 }),
      forProfit: num(f.desiredProfit) !== null ? solvePrice(base, { profit: num(f.desiredProfit)! }) : null,
      forMargin: num(f.desiredMargin) !== null ? solvePrice(base, { marginPct: num(f.desiredMargin)! }) : null,
      forMarkup: num(f.desiredMarkup) !== null ? solvePrice(base, { markupPct: num(f.desiredMarkup)! }) : null,
    };
  }, [f, fees]);

  async function save() {
    if (!productId) return;
    setSaving(true);
    try {
      await api(`/api/products/${productId}`, {
        method: "PATCH",
        body: { supplierPrice: num(f.supplierPrice), targetSalePrice: num(f.salePrice), shippingCost: num(f.shippingCost), otherCosts: num(f.otherCosts) },
      });
      toast.success("Saved — scores recalculated with your numbers");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setSaving(false);
    }
  }

  const r = calc?.result;
  const field = (k: keyof Fields, label: string, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`pc-${k}`}>{label}</Label>
      <Input id={`pc-${k}`} inputMode="decimal" value={f[k]} onChange={set(k)} placeholder={k === "feeOverride" ? "auto" : "0.00"} />
      {hint ? <p className="text-[10px] text-muted-foreground">{hint}</p> : null}
    </div>
  );

  return (
    <Card id="profit">
      <CardHeader>
        <CardTitle>Profit calculator</CardTitle>
        <CardDescription>
          Every field is editable. Fees are estimated from your fee settings ({fees.finalValueFeePct}% final value + {fees.regulatoryFeePct}% regulatory + per-order fee
          {!fees.vatRegistered && fees.applyVatToFees ? `, plus ${fees.vatRatePct}% VAT on fees` : ""}). Enter a fee amount to override.
        </CardDescription>
      </CardHeader>
      <CardContent className={cn("grid gap-6", compact ? "" : "lg:grid-cols-[1.2fr_1fr]")}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {field("supplierPrice", `Supplier price (${currency})`)}
            {field("supplierShipping", "Supplier delivery")}
            {field("salePrice", "Target sale price", salePriceNote ?? "What the buyer pays for the item")}
            {field("postageCharged", "Postage charged", "0 = free postage")}
            {field("shippingCost", "Your postage cost", f.shippingCost.trim() === "" ? "Not set — profit excludes it" : "What you pay to post one order")}
            {field("otherCosts", "Other costs", "Packaging, returns allowance…")}
            {field("feeOverride", "Fees (override)", "Leave blank to estimate")}
          </div>
          <Separator />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {field("desiredProfit", "Desired profit")}
            {field("desiredMargin", "Desired margin %")}
            {field("desiredMarkup", "Desired return on cost %", "Net profit as % of total cost")}
          </div>
          {productId ? (
            <Button variant="outline" size="sm" onClick={save} disabled={saving || num(f.supplierPrice) === null}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />} Save my numbers &amp; re-score
            </Button>
          ) : null}
        </div>
        <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
          {!calc ? (
            <p className="text-sm text-muted-foreground">Enter a supplier price to calculate profit.</p>
          ) : (
            <>
              <div className="space-y-1.5 text-sm">
                <Row label="Gross revenue" value={r ? formatMoney(r.grossRevenue, currency) : "—"} />
                <Row label={r?.fees.overridden ? "Fees (your figure)" : "Estimated fees"} value={r ? formatMoney(r.fees.total, currency) : "—"} />
                {r && !r.fees.overridden ? (
                  <div className="space-y-0.5 pl-3 text-[11px] text-muted-foreground">
                    <Row label="Final value fee" value={formatMoney(r.fees.finalValueFee, currency)} small />
                    <Row label="Regulatory fee" value={formatMoney(r.fees.regulatoryFee, currency)} small />
                    <Row label="Per-order fee" value={formatMoney(r.fees.perOrderFee, currency)} small />
                    {r.fees.promotedFee ? <Row label="Promoted listing" value={formatMoney(r.fees.promotedFee, currency)} small /> : null}
                    {r.fees.vatOnFees ? <Row label="VAT on fees" value={formatMoney(r.fees.vatOnFees, currency)} small /> : null}
                  </div>
                ) : null}
                {r && r.outputVat ? <Row label="VAT on sale" value={formatMoney(r.outputVat, currency)} /> : null}
                <Row label="Total costs" value={r ? formatMoney(r.totalCost, currency) : "—"} />
              </div>
              <Separator />
              <div className="grid grid-cols-3 gap-3">
                <Big label="Estimated profit" value={r ? formatMoney(r.profit, currency) : "—"} tone={r ? (r.profit >= minProfit ? "good" : r.profit >= 0 ? "ok" : "bad") : undefined} />
                <Big label="Margin" value={r ? `${r.marginPct.toFixed(1)}%` : "—"} tone={r ? (r.marginPct >= minMarginPct ? "good" : r.marginPct >= 0 ? "ok" : "bad") : undefined} />
                <Big label="Return on cost" value={r ? `${r.roiPct.toFixed(0)}%` : "—"} />
              </div>
              <Separator />
              <div className="space-y-1.5 text-sm">
                <Row label="Break-even price" value={formatMoney(calc.breakEven, currency)} strong />
                <Row label={`Price for ${formatMoney(num(f.desiredProfit), currency)} profit`} value={formatMoney(calc.forProfit, currency)} />
                <Row label={`Price for ${num(f.desiredMargin) ?? "—"}% margin`} value={calc.forMargin === null ? "Not reachable" : formatMoney(calc.forMargin, currency)} />
                <Row label={`Price for ${num(f.desiredMarkup) ?? "—"}% return on cost`} value={formatMoney(calc.forMarkup, currency)} />
              </div>
              <p className="text-[11px] text-muted-foreground">Estimates only — check your actual eBay category fee and any promotions before pricing.</p>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Row({ label, value, strong, small }: { label: string; value: string; strong?: boolean; small?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", small && "text-[11px]")}>
      <span className={strong ? "font-medium" : "text-muted-foreground"}>{label}</span>
      <span className={cn("tabular", strong ? "font-semibold" : "font-medium")}>{value}</span>
    </div>
  );
}

function Big({ label, value, tone }: { label: string; value: string; tone?: "good" | "ok" | "bad" }) {
  return (
    <div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn("text-xl font-semibold tracking-tight tabular", tone === "good" && "text-good", tone === "ok" && "text-ok", tone === "bad" && "text-bad")}>{value}</div>
    </div>
  );
}
