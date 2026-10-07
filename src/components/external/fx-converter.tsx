"use client";

import { useId, useState } from "react";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/client-api";
import { externalFreshness } from "@/lib/external/contract";
import { FX_CURRENCIES } from "@/lib/external/types";
import { ExternalFreshnessLabel } from "./status-chip";

interface FxResult {
  base: string;
  quote: string;
  rate: number;
  rateDate: string;
  fetchedAt: string;
  ageDays: number;
  stale: boolean;
  source: string;
  amount: number;
  converted: number;
}

/**
 * Supplier price in another currency → your currency at a PUBLISHED reference rate, always shown
 * with the rate's own date (a weekend or holiday rate is labelled as such, never as "today").
 * Optional: the profit maths never depends on it.
 */
export function FxConverter({ currency, onUse }: { currency: string; onUse?: (amount: number) => void }) {
  const id = useId();
  const supported = (FX_CURRENCIES as readonly string[]).includes(currency);
  const [amount, setAmount] = useState("");
  const [base, setBase] = useState(currency === "USD" ? "EUR" : "USD");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FxResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function convert(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(amount);
    if (!Number.isFinite(n) || n < 0) {
      setError("Enter the supplier price as a number.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const q = new URLSearchParams({ base, quote: currency, amount: String(n) });
      const { fx } = await api<{ fx: FxResult }>(`/api/external/fx?${q}`);
      setResult(fx);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "The reference-rate provider is unavailable — enter the converted cost yourself.");
    } finally {
      setBusy(false);
    }
  }

  if (!supported) {
    return <p className="text-[11px] text-muted-foreground">Currency conversion isn&apos;t available for {currency} (no published reference rate).</p>;
  }

  return (
    <div className="space-y-2" data-testid="fx-converter">
      <form onSubmit={convert} className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-amount`} className="text-[11px] leading-tight text-muted-foreground">
            Supplier price
          </Label>
          <Input id={`${id}-amount`} data-testid="fx-amount" type="number" inputMode="decimal" min="0" step="0.01" className="w-28 font-mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-base`} className="text-[11px] leading-tight text-muted-foreground">
            In currency
          </Label>
          <select
            id={`${id}-base`}
            data-testid="fx-base"
            value={base}
            onChange={(e) => setBase(e.target.value)}
            className="h-9 rounded-md border border-input bg-transparent px-2 font-mono text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
          >
            {FX_CURRENCIES.filter((c) => c !== currency).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline" size="sm" disabled={busy || amount === ""} data-testid="fx-convert" className="h-9">
          {busy ? <Loader2 className="animate-spin" /> : <ArrowRightLeft />} Convert to {currency}
        </Button>
      </form>
      <div aria-live="polite">
        {result ? (
          <div className="space-y-1 rounded-md border border-border/70 bg-surface-2/50 px-3 py-2 text-xs" data-testid="fx-result">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="font-mono text-sm">
                {result.amount} {result.base} ≈ <strong>{result.converted.toFixed(2)} {result.quote}</strong>
              </p>
              <ExternalFreshnessLabel freshness={result.stale ? "STALE" : externalFreshness("fx", result.rateDate, new Date())} />
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 font-mono text-[11px]" data-testid="fx-facts">
              <dt className="text-subtle">From</dt>
              <dd>{result.base}</dd>
              <dt className="text-subtle">To</dt>
              <dd>{result.quote}</dd>
              <dt className="text-subtle">Rate</dt>
              <dd>
                1 {result.base} = {result.rate} {result.quote}
              </dd>
              <dt className="text-subtle">Rate date</dt>
              <dd>{result.rateDate}</dd>
            </dl>
            <p className="text-muted-foreground">
              1 {result.base} = {result.rate} {result.quote} · reference rate dated <span className="font-mono">{result.rateDate}</span>
              {result.ageDays > 0 ? ` (${result.ageDays} day${result.ageDays === 1 ? "" : "s"} old — rates aren't published at weekends or on holidays)` : ""} · {result.source}
            </p>
            {result.stale ? <p className="text-warn">STALE — the latest available rate is from {result.rateDate}; check a current rate before relying on it.</p> : null}
            <p className="text-[11px] text-subtle">EXTERNAL API · mid-market reference rate (ECB data via Frankfurter). Your bank, card or supplier will charge a different rate.</p>
            {onUse ? (
              <Button type="button" variant="ghost" size="sm" className={result.stale ? "mt-1 h-7 px-2 text-warn" : "mt-1 h-7 px-2"} data-testid="fx-use" onClick={() => onUse(Math.round(result.converted * 100) / 100)}>
                {result.stale ? `Use anyway — stale rate from ${result.rateDate}` : `Use ${result.converted.toFixed(2)} ${result.quote} as the supplier cost`}
              </Button>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-warn">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
