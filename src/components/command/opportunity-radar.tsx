"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Crosshair, Table2 } from "lucide-react";
import type { RadarPoint } from "@/lib/services/command/command-center-service";
import { DecisionChip, verdictTone } from "@/components/system/verdict";
import { cn } from "@/lib/utils";

/**
 * OPPORTUNITY RADAR — every analysed product placed by opportunity (x) against how much the
 * analyst can trust its own conclusion (y). Top-right = evidenced opportunity; bottom-right =
 * promising but unproven. Colour = Phase 6 verdict; hollow = demo data; a ring = contradictory
 * evidence. Points are real products only; with none, the radar says so.
 */

const FILL: Record<string, string> = { good: "var(--good)", info: "var(--info)", warn: "var(--warn)", bad: "var(--bad)", muted: "var(--subtle)", core: "var(--core)" };
const W = 360;
const H = 300;
const PAD = { l: 34, r: 12, t: 12, b: 28 };
const OPP_LINE = 60;
const CONF_LINE = 50;

const x = (v: number) => PAD.l + (v / 100) * (W - PAD.l - PAD.r);
const y = (v: number) => H - PAD.b - (v / 100) * (H - PAD.t - PAD.b);

export function OpportunityRadar({ points }: { points: RadarPoint[] }) {
  const patternId = useId();
  const plotted = points.filter((p) => p.opportunity !== null);
  const unscored = points.length - plotted.length;
  const [focus, setFocus] = useState<string | null>(plotted[0]?.productId ?? null);
  const [table, setTable] = useState(false);
  const sel = plotted.find((p) => p.productId === focus) ?? null;
  const quad = (p: RadarPoint) => (p.opportunity! >= OPP_LINE ? (p.confidence >= CONF_LINE ? "evidenced" : "unproven") : p.confidence >= CONF_LINE ? "weak" : "thin");
  const qCount = (q: string) => plotted.filter((p) => quad(p) === q).length;

  if (!points.length) {
    return (
      <div className="flex h-full min-h-56 flex-col items-center justify-center gap-2 text-center" data-testid="radar-empty">
        <Crosshair className="size-6 text-subtle" aria-hidden />
        <p className="text-sm font-medium">No products on the radar yet</p>
        <p className="max-w-sm text-xs text-muted-foreground">Analyse a product or capture one with the Browser Companion — it appears here placed by opportunity and evidence confidence.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="opportunity-radar">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-[10px] text-muted-foreground">
        <span className="rounded-full border border-good/30 bg-good/5 px-2 py-0.5">
          <b className="text-good tabular">{qCount("evidenced")}</b> evidenced
        </span>
        <span className="rounded-full border border-warn/30 bg-warn/5 px-2 py-0.5">
          <b className="text-warn tabular">{qCount("unproven")}</b> promising, unproven
        </span>
        <span className="rounded-full border border-border px-2 py-0.5">
          <b className="text-foreground tabular">{qCount("weak") + qCount("thin")}</b> weak
        </span>
        {unscored ? <span className="text-subtle">{unscored} unscored (not plotted)</span> : null}
        <button type="button" onClick={() => setTable((t) => !t)} className={cn("ml-auto inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 hover:bg-surface-2 hover:text-foreground", table ? "border-core/50 bg-core/10 text-core" : "border-border/70")} aria-pressed={table}>
          <Table2 className="size-3.5" aria-hidden /> Table view
        </button>
      </div>

      {table ? (
        <div className="max-h-80 overflow-auto rounded-md border">
          <table className="w-full text-xs">
            <caption className="sr-only">Products by opportunity and confidence</caption>
            <thead className="sticky top-0 bg-surface-2">
              <tr className="label-caps text-left">
                <th className="px-2 py-1.5">Product</th>
                <th className="px-2 py-1.5 text-right">Opp.</th>
                <th className="px-2 py-1.5 text-right">Conf.</th>
                <th className="px-2 py-1.5">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {[...plotted].sort((a, b) => (b.opportunity ?? 0) - (a.opportunity ?? 0)).map((p) => (
                <tr key={p.productId} className="border-t border-border/60">
                  <td className="max-w-48 truncate px-2 py-1.5">
                    <Link href={`/products/${p.productId}`} className="hover:underline">
                      {p.title}
                    </Link>
                    {p.isDemo ? <span className="ml-1 text-[10px] text-excellent">DEMO</span> : null}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular">{p.opportunity}</td>
                  <td className="px-2 py-1.5 text-right tabular">{p.confidence}</td>
                  <td className="px-2 py-1.5">
                    <DecisionChip verdict={p.verdict} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_13rem] xl:grid-cols-[minmax(0,1fr)_minmax(0,0.76fr)]">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none" role="group" aria-label={`Opportunity radar: ${plotted.length} products by opportunity and confidence`}>
            <defs>
              <pattern id={patternId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(40)">
                <line x1="0" x2="0" y1="0" y2="7" stroke="var(--core)" strokeOpacity="0.1" strokeWidth="1" />
              </pattern>
            </defs>
            <rect x={x(0)} y={y(100)} width={x(100)-x(0)} height={y(0)-y(100)} fill="var(--background)" />
            {/* quadrants */}
            <rect x={x(OPP_LINE)} y={y(100)} width={x(100) - x(OPP_LINE)} height={y(CONF_LINE) - y(100)} fill="color-mix(in oklch, var(--good) 6%, transparent)" />
            <rect x={x(OPP_LINE)} y={y(CONF_LINE)} width={x(100) - x(OPP_LINE)} height={y(0) - y(CONF_LINE)} fill="color-mix(in oklch, var(--warn) 5%, transparent)" />
            <rect x={x(OPP_LINE)} y={y(CONF_LINE)} width={x(100) - x(OPP_LINE)} height={y(0) - y(CONF_LINE)} fill={`url(#${patternId})`} />
            {[0, 25, 50, 75, 100].map((v) => (
              <g key={v}>
                <line x1={x(v)} x2={x(v)} y1={y(0)} y2={y(100)} stroke="var(--chart-grid)" strokeWidth={1} />
                <line x1={x(0)} x2={x(100)} y1={y(v)} y2={y(v)} stroke="var(--chart-grid)" strokeWidth={1} />
                <text x={x(v)} y={H - 10} textAnchor="middle" fontSize={9} fill="var(--chart-axis)" fontFamily="var(--font-mono)">
                  {v}
                </text>
                <text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" fontSize={9} fill="var(--chart-axis)" fontFamily="var(--font-mono)">
                  {v}
                </text>
              </g>
            ))}
            <line x1={x(OPP_LINE)} x2={x(OPP_LINE)} y1={y(0)} y2={y(100)} stroke="var(--border-strong)" strokeDasharray="3 3" />
            <line x1={x(0)} x2={x(100)} y1={y(CONF_LINE)} y2={y(CONF_LINE)} stroke="var(--border-strong)" strokeDasharray="3 3" />
            <text x={x(1)} y={y(97)} fontSize={9} fill="var(--chart-axis)" fontFamily="var(--font-mono)" letterSpacing="0.08em">WEAK</text>
            <text x={x(99)} y={y(97)} textAnchor="end" fontSize={9} fill="var(--good)" fontFamily="var(--font-mono)" letterSpacing="0.08em">
              EVIDENCED
            </text>
            <text x={x(99)} y={y(3)} textAnchor="end" fontSize={9} fill="var(--warn)" fontFamily="var(--font-mono)" letterSpacing="0.08em">
              UNPROVEN
            </text>
            <text x={(x(0) + x(100)) / 2} y={H - 1} textAnchor="middle" fontSize={9} fill="var(--chart-axis)" fontFamily="var(--font-mono)" letterSpacing="0.1em">
              OPPORTUNITY →
            </text>
            <text x={9} y={(y(0) + y(100)) / 2} textAnchor="middle" fontSize={9} fill="var(--chart-axis)" fontFamily="var(--font-mono)" letterSpacing="0.1em" transform={`rotate(-90 9 ${(y(0) + y(100)) / 2})`}>
              EVIDENCE CONFIDENCE →
            </text>
            {sel ? <g aria-hidden>
              <line x1={x(0)} x2={x(sel.opportunity!)} y1={y(sel.confidence)} y2={y(sel.confidence)} stroke="var(--core)" strokeOpacity="0.6" strokeDasharray="1 3" />
              <line x1={x(sel.opportunity!)} x2={x(sel.opportunity!)} y1={y(0)} y2={y(sel.confidence)} stroke="var(--core)" strokeOpacity="0.6" strokeDasharray="1 3" />
            </g> : null}
            {plotted.map((p) => {
              const tone = FILL[verdictTone(p.verdict)];
              const on = p.productId === focus;
              return (
                <a
                  key={p.productId}
                  href={`/products/${p.productId}`}
                  onMouseEnter={() => setFocus(p.productId)}
                  onFocus={() => setFocus(p.productId)}
                  aria-label={`${p.title}: opportunity ${p.opportunity}, confidence ${p.confidence}, verdict ${p.verdict.replace(/_/g, " ")}${p.isDemo ? ", demo data" : ""}`}
                  className="outline-none [&:focus-visible_circle.hit]:stroke-[var(--ring)]"
                >
                  <circle cx={x(p.opportunity!)} cy={y(p.confidence)} r={7 + (100-p.confidence)/7} fill={tone} fillOpacity="0.05" stroke={tone} strokeOpacity="0.12" />
                  {p.contradictions ? <circle cx={x(p.opportunity!)} cy={y(p.confidence)} r={on ? 10 : 8} fill="none" stroke="var(--warn)" strokeWidth={1} strokeDasharray="2 2" /> : null}
                  <circle
                    className="hit"
                    cx={x(p.opportunity!)}
                    cy={y(p.confidence)}
                    r={on ? 6.5 : 4.5}
                    fill={p.isDemo ? "var(--surface-1)" : tone}
                    stroke={tone}
                    strokeWidth={p.isDemo ? 1.5 : on ? 2 : 0}
                  />
                </a>
              );
            })}
          </svg>
          <div className="min-w-0 rounded-md border border-border/70 bg-background/80 p-3 text-xs" aria-live="polite">
            {sel ? (
              <div className="space-y-2">
                <p className="label-caps text-core">Target</p>
                <Link href={`/products/${sel.productId}`} className="line-clamp-2 text-sm font-medium hover:underline">
                  {sel.title}
                </Link>
                <DecisionChip verdict={sel.verdict} />
                <dl className="grid grid-cols-2 gap-x-2 gap-y-1 tabular">
                  <dt className="text-muted-foreground">Opportunity</dt>
                  <dd className="text-right font-medium">{sel.opportunity}/100</dd>
                  <dd className="col-span-2 mb-1.5 h-1 rounded-full bg-surface-3" aria-hidden><span className="block h-full rounded-full bg-info" style={{width: `${sel.opportunity}%`}} /></dd>
                  <dt className="text-muted-foreground">Confidence</dt>
                  <dd className="text-right font-medium">{sel.confidence}/100</dd>
                  <dd className="col-span-2 mb-1.5 h-1 rounded-full bg-surface-3" aria-hidden><span className="block h-full rounded-full bg-core" style={{width: `${sel.confidence}%`}} /></dd>
                  <dt className="text-muted-foreground">Margin</dt>
                  <dd className="text-right font-medium">{sel.marginPct === null ? "—" : `${Math.round(sel.marginPct)}%`}</dd>
                  <dt className="text-muted-foreground">Demand</dt>
                  <dd className={cn("text-right font-medium", sel.soldData ? "text-good" : "text-warn")}>{sel.demandBasis ?? (sel.soldData ? "sold data" : "no sold data")}</dd>
                </dl>
                {sel.contradictions ? <p className="text-warn">{sel.contradictions} contradiction{sel.contradictions === 1 ? "" : "s"} in the evidence</p> : null}
                {sel.isDemo ? <p className="text-excellent">DEMO data — not real</p> : null}
                <p className="text-[10.5px] leading-relaxed text-muted-foreground">A larger halo means less evidence confidence. Opportunity is not proof of demand.</p>
              </div>
            ) : (
              <p className="text-muted-foreground">Hover or tab to a point.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
