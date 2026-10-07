import { cn } from "@/lib/utils";

/** A tiny trend line from real points (≥ 2). Fewer points → nothing is drawn (no invented trend). */
export function Sparkline({ values, width = 96, height = 24, label, className, tone = "core" }: { values: Array<number | null>; width?: number; height?: number; label: string; className?: string; tone?: "core" | "good" | "bad" | "warn" }) {
  const pts = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (pts.length < 2) return <span className={cn("text-[11px] text-subtle", className)}>not enough history</span>;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const step = width / (pts.length - 1);
  const d = pts.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`).join(" ");
  const color = { core: "var(--core)", good: "var(--good)", bad: "var(--bad)", warn: "var(--warn)" }[tone];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn("overflow-visible", className)} role="img" aria-label={`${label}: ${pts[0]} → ${pts[pts.length - 1]} over ${pts.length} observations`}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={(pts.length - 1) * step} cy={height - 2 - ((pts[pts.length - 1] - min) / span) * (height - 4)} r={2} fill={color} />
    </svg>
  );
}
