"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RotateCcw, Save } from "lucide-react";
import { MARKETPLACE_POLICY_RETAILER } from "@/lib/domain/marketplace-policy";
import { PolicyInfo } from "@/components/system/policy-info";
import { toast } from "sonner";
import { DEFAULT_SETTINGS, PRIVATE_SELLER_FEES, DEFAULT_FEES, type ResearchSettings } from "@/lib/domain/settings";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/client-api";
import { Panel } from "@/components/system/panel";

const MARKETPLACES = [
  ["EBAY_GB", "eBay UK (GBP)"],
  ["EBAY_US", "eBay US (USD)"],
  ["EBAY_DE", "eBay Germany (EUR)"],
  ["EBAY_FR", "eBay France (EUR)"],
  ["EBAY_IT", "eBay Italy (EUR)"],
  ["EBAY_ES", "eBay Spain (EUR)"],
  ["EBAY_CA", "eBay Canada (CAD)"],
] as const;

export function ResearchSettingsForm({ initial }: { initial: ResearchSettings }) {
  const router = useRouter();
  const [s, setS] = useState<ResearchSettings>(initial);
  const [busy, setBusy] = useState(false);
  const weightTotal = s.weights.demand + s.weights.competition + s.weights.profit + s.weights.risk;

  async function save() {
    setBusy(true);
    try {
      await api("/api/settings", { method: "PUT", body: s });
      toast.success("Settings saved. New analyses use them; existing results update when re-scored or refreshed.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save settings");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Panel label="Market & research filters" id="research" className="scroll-mt-24">
        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">Your research rules. A common starting point is ≥3 sales in 30 days and a £20+ selling price — these are filters, not guarantees.</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label id="lbl-marketplace">Marketplace</Label>
            <Select value={s.ebayMarketplace} onValueChange={(v) => setS((p) => ({ ...p, ebayMarketplace: v as ResearchSettings["ebayMarketplace"] }))}>
              <SelectTrigger aria-labelledby="lbl-marketplace">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MARKETPLACES.map(([k, l]) => (
                  <SelectItem key={k} value={k}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">Amazon links must come from the matching country (eBay UK ↔ amazon.co.uk). Currency follows the marketplace.</p>
          </div>
          <div className="space-y-1.5">
            <Label id="lbl-period">Default sales period</Label>
            <Select value={String(s.salesPeriodDays)} onValueChange={(v) => setS((p) => ({ ...p, salesPeriodDays: Number(v) as ResearchSettings["salesPeriodDays"] }))}>
              <SelectTrigger aria-labelledby="lbl-period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[7, 30, 60, 90].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    Last {d} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <N s={s} setS={setS} path="minSales" label="Minimum sales" hint="in the sales period" />
          <N s={s} setS={setS} path="minSellingPrice" label="Default minimum selling price" step="0.01" />
          <N s={s} setS={setS} path="minProfit" label="Minimum profit per sale" step="0.01" />
          <N s={s} setS={setS} path="minMarginPct" label="Minimum margin %" step="0.5" />
          <N s={s} setS={setS} path="maxCompetitors" label="Maximum competitor count" />
        </div>
      </Panel>

      <Panel label="Scoring" id="scoring" className="scroll-mt-24">
        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">Opportunity = demand × {s.weights.demand} + (100 − competition) × {s.weights.competition} + profit × {s.weights.profit} + (100 − risk) × {s.weights.risk}, divided by{" "}
            {weightTotal}. Thresholds decide what counts as a competitor, when to say Oversaturated or Insufficient data.</p>
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-4">
            <N s={s} setS={setS} path="weights.demand" label="Demand weight" />
            <N s={s} setS={setS} path="weights.competition" label="Low-competition weight" />
            <N s={s} setS={setS} path="weights.profit" label="Profit weight" />
            <N s={s} setS={setS} path="weights.risk" label="Low-risk weight" />
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <N s={s} setS={setS} path="ratioThresholds.veryStrong" label="Ratio: very strong ≥" step="0.05" />
            <N s={s} setS={setS} path="ratioThresholds.healthy" label="Ratio: healthy ≥" step="0.05" />
            <N s={s} setS={setS} path="ratioThresholds.moderate" label="Ratio: moderate ≥" step="0.05" />
            <N s={s} setS={setS} path="ratioThresholds.crowded" label="Ratio: crowded ≥" step="0.05" hint="below = potentially oversaturated" />
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <N s={s} setS={setS} path="competitorMatchThreshold" label="Competitor match ≥ %" hint="Counts towards demand & competition" />
            <N s={s} setS={setS} path="similarMatchThreshold" label="Similar product ≥ %" />
            <N s={s} setS={setS} path="minDataConfidence" label="Min. data confidence %" hint="Below this → Insufficient data" />
            <N s={s} setS={setS} path="lowDemandMaxSales30" label="Low demand: ≤ sales / 30d" />
            <N s={s} setS={setS} path="oversaturatedMinCompetitors" label="Oversaturated needs ≥ sellers" />
            <N s={s} setS={setS} path="strongSales30" label="“Strong” 30-day sales" hint="Scales the demand score" />
            <N s={s} setS={setS} path="strongSales7" label="“Strong” 7-day sales" />
          </div>
        </div>
      </Panel>

      <Panel label="Data sources" id="data-sources-access" className="scroll-mt-24">
        <div className="grid gap-3 md:grid-cols-2">
          <B s={s} setS={setS} path="productResearchAvailable" label="I have eBay Product Research" hint="Seller Hub → Research. When off, Arbitra never offers importing it as a next step; your own eBay captures are enough. Imports stay available under Advanced data." />
        </div>
      </Panel>

      <Panel label="Fees, VAT & costs" id="fees" className="scroll-mt-24">
        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">Your own fee assumptions — profit is always labelled as an estimate. Defaults reflect eBay UK business-seller fees (final value fee varies by category; per-order fee
            £0.30 up to £10, £0.40 above; 0.35% regulatory operating fee; fees exclude VAT). Check eBay&apos;s fee page for your category.</p>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setS((p) => ({ ...p, fees: { ...DEFAULT_FEES, vatRegistered: p.fees.vatRegistered } }))}>
              eBay UK business seller preset
            </Button>
            <Button variant="outline" size="sm" onClick={() => setS((p) => ({ ...p, fees: { ...p.fees, ...PRIVATE_SELLER_FEES } }))}>
              UK private seller preset (no selling fees)
            </Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <N s={s} setS={setS} path="fees.finalValueFeePct" label="Final value fee %" step="0.1" />
            <N s={s} setS={setS} path="fees.perOrderFeeSmall" label="Per-order fee (small)" step="0.01" />
            <N s={s} setS={setS} path="fees.perOrderFeeLarge" label="Per-order fee (large)" step="0.01" />
            <N s={s} setS={setS} path="fees.perOrderThreshold" label="Small/large threshold" step="0.01" />
            <N s={s} setS={setS} path="fees.regulatoryFeePct" label="Regulatory fee %" step="0.01" />
            <N s={s} setS={setS} path="fees.promotedListingPct" label="Promoted listing %" step="0.1" />
            <N s={s} setS={setS} path="fees.vatRatePct" label="VAT rate %" step="0.5" />
            <N s={s} setS={setS} path="fees.otherCostsPerOrder" label="Other costs / order" step="0.01" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Opt s={s} setS={setS} path="fees.postageCostPerOrder" label="Your postage cost / order (£)" step="0.01" hint="What you pay to post one order. Leave blank if you don't know yet — profit is then shown EXCLUDING postage. Enter 0 only if a wholesale supplier ships to your buyer." />
            <PolicyInfo note={MARKETPLACE_POLICY_RETAILER} className="self-end" testId="dropship-policy" />
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <B s={s} setS={setS} path="fees.vatRegistered" label="I'm VAT registered" hint="Output VAT is deducted from sales; VAT on fees is reclaimable." />
            <B s={s} setS={setS} path="fees.applyVatToFees" label="Add VAT to eBay fees" hint="Applies when not VAT registered." />
            <B s={s} setS={setS} path="fees.supplierVatReclaimable" label="Supplier VAT reclaimable" hint="VAT-registered only, with a VAT invoice." />
          </div>
        </div>
      </Panel>

      <div className="surface-panel sticky bottom-20 z-10 flex flex-wrap items-center justify-end gap-2 rounded-lg p-2.5 shadow-lg backdrop-blur lg:bottom-4">
        <span className="mr-auto hidden text-[11px] text-muted-foreground sm:inline">Changes apply to new analyses and re-scores.</span>
        <Button variant="outline" onClick={() => setS({ ...DEFAULT_SETTINGS, ebayMarketplace: s.ebayMarketplace, currency: s.currency })}>
          <RotateCcw /> Reset to defaults
        </Button>
        <Button onClick={save} disabled={busy || weightTotal <= 0} className="shadow-lg">
          {busy ? <Loader2 className="animate-spin" /> : <Save />} Save settings
        </Button>
      </div>
    </div>
  );
}

function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

function setPath<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const o = obj as Record<string, unknown>;
  return { ...o, [head]: rest.length ? setPath(o[head], rest.join("."), value) : value } as T;
}

type FieldProps = { s: ResearchSettings; setS: React.Dispatch<React.SetStateAction<ResearchSettings>>; path: string; label: string; hint?: string };

function N({ s, setS, path, label, hint, step = "1" }: FieldProps & { step?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={path} className="text-[11px] text-muted-foreground">{label}</Label>
      <Input
        id={path}
        type="number"
        inputMode="decimal"
        className="font-mono"
        step={step}
        value={String(getPath(s, path))}
        onChange={(e) => {
          const v = e.target.value === "" ? 0 : Number(e.target.value);
          setS((prev) => setPath(prev, path, v));
        }}
      />
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** A number that may be left blank (= not set / unknown). */
function Opt({ s, setS, path, label, hint, step = "1" }: FieldProps & { step?: string }) {
  const v = getPath(s, path);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={path} className="text-[11px] text-muted-foreground">{label}</Label>
      <Input
        id={path}
        type="number"
        inputMode="decimal"
        className="font-mono"
        step={step}
        min="0"
        placeholder="not set"
        value={v === null || v === undefined ? "" : String(v)}
        onChange={(e) => {
          const next = e.target.value === "" ? null : Number(e.target.value);
          setS((prev) => setPath(prev, path, next));
        }}
      />
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function B({ s, setS, path, label, hint }: FieldProps) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-border/70 bg-surface-1/40 px-3 py-2">
      <div>
        <Label htmlFor={path} className="text-foreground">
          {label}
        </Label>
        {hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch id={path} checked={Boolean(getPath(s, path))} onCheckedChange={(v) => setS((p) => setPath(p, path, v))} />
    </div>
  );
}
