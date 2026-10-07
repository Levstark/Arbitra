"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export interface FilterState {
  minSold: string;
  period: string;
  additionalSold: string;
  minPrice: string;
  maxPrice: string;
  minMarginPct: string;
  maxCompetition: string;
  minOpportunity: string;
}

export function defaultFilters(minSales = 3, minPrice = 20, period = 30): FilterState {
  return { minSold: String(minSales), period: String(period), additionalSold: "", minPrice: String(minPrice), maxPrice: "", minMarginPct: "", maxCompetition: "", minOpportunity: "" };
}

export function filtersToPayload(f: FilterState) {
  const n = (v: string) => (v.trim() === "" ? null : Number(v));
  return {
    minSold: n(f.minSold) ?? 0,
    period: Number(f.period),
    additionalSold: n(f.additionalSold),
    minPrice: n(f.minPrice),
    maxPrice: n(f.maxPrice),
    minMarginPct: n(f.minMarginPct),
    maxCompetition: n(f.maxCompetition),
    minOpportunity: n(f.minOpportunity),
  };
}

export function ScanFilters({ value, onChange, show = ["minSold", "period", "additionalSold", "minPrice", "maxPrice", "minMarginPct", "maxCompetition", "minOpportunity"] }: { value: FilterState; onChange: (f: FilterState) => void; show?: Array<keyof FilterState> }) {
  const set = (k: keyof FilterState) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value });
  const field = (k: keyof FilterState, label: string, placeholder = "optional", prefix?: string) =>
    show.includes(k) ? (
      <div className="space-y-1.5">
        <Label htmlFor={`f-${k}`} className="text-[11px] text-muted-foreground">{label}</Label>
        <div className="relative">
          {prefix ? <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">{prefix}</span> : null}
          <Input id={`f-${k}`} inputMode="decimal" value={value[k]} onChange={set(k)} placeholder={placeholder} className={prefix ? "pl-7 font-mono" : "font-mono"} />
        </div>
      </div>
    ) : null;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {field("minSold", "Minimum sold quantity", "3")}
      {show.includes("period") ? (
        <div className="space-y-1.5">
          <Label className="text-[11px] text-muted-foreground">Period</Label>
          <Select value={value.period} onValueChange={(v) => onChange({ ...value, period: v })}>
            <SelectTrigger aria-label="Period">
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
      ) : null}
      {field("additionalSold", "Additional sold quantity")}
      {field("minPrice", "Minimum price", "20", "£")}
      {field("maxPrice", "Maximum price", "optional", "£")}
      {field("minMarginPct", "Minimum margin %")}
      {field("maxCompetition", "Maximum competition", "sellers")}
      {field("minOpportunity", "Min. opportunity score")}
    </div>
  );
}
