/** Alert rule labels — shared by server and client components. */

export const ALERT_OPTIONS = [
  { type: "supplier_price_below", label: "Supplier price drops below", unit: "£", needsThreshold: true },
  { type: "opportunity_above", label: "Opportunity score exceeds", unit: "", needsThreshold: true },
  { type: "competitors_below", label: "Competitor count falls below", unit: "", needsThreshold: true },
  { type: "margin_above", label: "Estimated margin exceeds", unit: "%", needsThreshold: true },
  { type: "out_of_stock", label: "Product goes out of stock", unit: "", needsThreshold: false },
  { type: "source_price_increase", label: "Source price increases", unit: "", needsThreshold: false },
] as const;

export function alertLabel(type: string, threshold: number | null) {
  const o = ALERT_OPTIONS.find((a) => a.type === type);
  if (!o) return type;
  if (!o.needsThreshold) return o.label;
  if (threshold === null || !Number.isFinite(threshold)) return `${o.label} (no threshold set)`;
  return `${o.label} ${o.unit === "£" ? `£${threshold.toFixed(2)}` : `${threshold}${o.unit}`}`;
}
