import Link from "next/link";
import { Cpu, Info } from "lucide-react";
import type { CommandCenter } from "@/lib/services/command/command-center-service";
import { PROVENANCE_LABELS, type ProvenanceClass } from "@/lib/analyst/types";
import { decisionWord } from "@/components/system/verdict";
import { Panel } from "@/components/system/panel";
import { freshnessBand, relativeAge } from "@/components/system/status";

const PROVENANCE: Array<[ProvenanceClass, string]> = [
  ["OWN_STORE_VERIFIED", "var(--prov-own)"], ["MARKETPLACE_API", "var(--prov-api)"],
  ["IMPORTED", "var(--prov-imported)"], ["DIRECTLY_OBSERVED", "var(--prov-observed)"],
  ["USER_SUPPLIED", "var(--prov-user)"], ["EXTERNAL_API", "var(--prov-external)"],
  ["THIRD_PARTY", "var(--prov-third)"], ["INFERRED", "var(--inferred)"],
  ["DEMO", "var(--excellent)"], ["UNAVAILABLE", "var(--subtle)"],
];

/** These are display summaries of the existing snapshot, never a new score or verdict. */
export function coreReadings(cc: CommandCenter, now: Date) {
  const scores = cc.radar.flatMap((p) => p.opportunity === null ? [] : [p.opportunity]);
  const dates = cc.freshness.flatMap((f) => f.at ? [f.at] : []).sort();
  return {
    opportunity: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    best: scores.length ? Math.max(...scores) : null,
    scored: scores.length,
    latest: dates.at(-1) ?? null,
    fresh: cc.freshness.filter((f) => freshnessBand(f.at, now) === "fresh").length,
    signals: Object.values(cc.signals.counts7).reduce((a, b) => a + b, 0),
    evidenced: cc.verdictCounts.STRONG_SELL + cc.verdictCounts.SELL,
  };
}

function Arc({ radius, value, colour, width = 9, glow = false, offset = 0 }: { radius: number; value: number | null; colour: string; width?: number; glow?: boolean; offset?: number }) {
  if (value === null || value <= 0) return null;
  return <circle cx="190" cy="190" r={radius} fill="none" stroke={colour} strokeWidth={width} strokeLinecap="round" pathLength="100" strokeDasharray={`${Math.min(100, value)} 100`} strokeDashoffset={-offset} transform="rotate(-90 190 190)" style={glow ? { filter: `drop-shadow(0 0 5px ${colour})` } : undefined} />;
}

function Reading({ label, value, detail, colour, href }: { label: string; value: string | number | null; detail: string; colour: string; href?: string }) {
  const body = <>
    <dt className="flex items-center gap-1.5 font-mono text-[9px] tracking-[0.13em] text-subtle uppercase">
      <span className="h-0.5 w-2.5 shrink-0 rounded-full" style={{ background: colour, boxShadow: `0 0 6px ${colour}` }} aria-hidden />{href ? <Link href={href} className="inline-flex items-center rounded-sm hover:text-core pointer-coarse:min-h-6">{label}</Link> : label}
    </dt>
    <dd className="mt-1 font-mono text-xl leading-none tracking-tight tabular" style={{ color: value === null ? "var(--subtle)" : colour === "var(--core)" || colour === "var(--bad)" ? colour : undefined }}>{value ?? "—"}</dd>
    <dd className="mt-1.5 text-[10.5px] leading-relaxed text-muted-foreground">{detail}</dd>
  </>;
  return <div className="min-w-0">{body}</div>;
}

/** Static concentric instruments: opportunity, confidence, provenance mix, then fresh sources.
 * No timer, synthetic activity, invented health score or outbound request is involved. */
export function IntelligenceCore({ cc, now }: { cc: CommandCenter; now: Date }) {
  const r = coreReadings(cc, now);
  const provenance = PROVENANCE.filter(([key]) => (cc.evidence.counts[key] ?? 0) > 0);
  const latestRun = cc.agents.runs[0];
  
  const rings = provenance.map(([key, colour], index) => {
    const share = 
    ((cc.evidence.counts[key] ?? 0) / cc.evidence.total) * 100;

    const start = provenance
      .slice(0, index)
      .reduce(
        (sum, [previousKey]) =>
        sum + 
      ((cc.evidence.counts[previousKey] ?? 0) / cc.evidence.total) * 100, 0,
    );
    return <Arc key={key} radius={144} value={Math.max(0.2, share - (provenance.length > 1 ? 0.6 : 0))} offset={start} colour={colour} width={6} />;
  });
  // one decision vocabulary: SELL / WATCH / AVOID / RESEARCH REQUIRED
  const decisions = { SELL: cc.verdictCounts.STRONG_SELL + cc.verdictCounts.SELL, WATCH: cc.verdictCounts.WATCH, AVOID: cc.verdictCounts.AVOID + cc.verdictCounts.STRONG_AVOID, "RESEARCH REQUIRED": cc.verdictCounts.RESEARCH_MORE };
  const dominant = Object.entries(decisions).sort((a, b) => b[1] - a[1])[0];
  const state = dominant?.[1] ? `${dominant[1]} × ${dominant[0]}` : "AWAITING EVIDENCE";
  const label = `Intelligence state: ${cc.portfolio.products} products; opportunity ${r.opportunity ?? "unavailable"}; confidence ${cc.confidence.average ?? "unavailable"}; ${r.fresh} of ${cc.freshness.length} sources fresh. Rings show stored research, not live activity.`;

  return (
    <Panel label="ARBITRA CORE" title="Intelligence state" icon={Cpu} tone="core" meta={<span>{decisions.SELL} sell · {decisions.WATCH} watch</span>} bodyClassName="p-3 sm:p-4" data-testid="intelligence-core">
      <figure aria-label={label}>
        <svg viewBox="0 0 380 380" className="mx-auto block aspect-square w-full max-w-[390px]" role="img" aria-label={label} data-testid="core-rings">
          <circle cx="190" cy="190" r="173" fill="color-mix(in srgb, var(--core) 2%, var(--surface-1))" stroke="color-mix(in srgb, var(--core) 8%, transparent)" strokeWidth="9" />
          {Array.from({ length: 72 }, (_, i) => <line key={i} x1="190" y1={i % 6 === 0 ? "12" : "15"} x2="190" y2="18" transform={`rotate(${i * 5} 190 190)`} stroke="var(--core)" strokeOpacity={i % 6 === 0 ? 0.4 : 0.15} strokeWidth={i % 6 === 0 ? 1.5 : 1} />)}
          {[162, 144, 123, 103].map((radius) => <circle key={radius} cx="190" cy="190" r={radius} fill="none" stroke="var(--surface-3)" strokeWidth={radius === 162 ? 4 : 9} />)}
          <Arc radius={162} value={cc.freshness.length ? r.fresh / cc.freshness.length * 100 : null} colour="var(--good)" width={4} />
          {rings}
          <Arc radius={123} value={cc.confidence.average} colour="var(--core)" glow />
          <Arc radius={103} value={r.opportunity} colour="var(--info)" glow />
          <circle cx="190" cy="190" r="63" fill="var(--background)" stroke="color-mix(in srgb, var(--core) 45%, transparent)" />
          <circle cx="190" cy="190" r="58" fill="none" stroke="var(--core)" strokeOpacity="0.3" strokeDasharray="1 3" />
          <text x="190" y="159" textAnchor="middle" fill="var(--core)" fontFamily="var(--font-mono)" fontSize="9" letterSpacing="2.4">ARBITRA CORE</text>
          <text x="190" y="195" textAnchor="middle" fill="var(--foreground)" fontFamily="var(--font-sans)" fontSize="34" fontWeight="600">{cc.portfolio.products}</text>
          <text x="190" y="212" textAnchor="middle" fill="var(--subtle)" fontFamily="var(--font-mono)" fontSize="9" letterSpacing="1.7">PRODUCTS</text>
          <text x="190" y="231" textAnchor="middle" fill="var(--muted-foreground)" fontFamily="var(--font-mono)" fontSize="8.5" letterSpacing="0.3">{state}</text>
        </svg>
        <figcaption className="sr-only">From the centre out: average opportunity of scored radar products, average analyst confidence, evidence provenance mix, and share of source categories updated in the last two days. Demo data never becomes independent evidence.</figcaption>
      </figure>

      <dl className="mt-2 grid grid-cols-2 gap-x-5 gap-y-5 px-2 pb-3" aria-label="Key readings">
        <Reading label="Opportunity" value={r.opportunity} detail={r.scored ? `avg · top ${r.best} · ${r.scored} scored` : "no scored products"} colour="var(--info)" href="/pulse" />
        <Reading label="Confidence" value={cc.confidence.average} detail="average across products — not the score" colour="var(--core)" />
        <Reading label="Evidence" value={cc.evidence.independentShare === null ? null : `${cc.evidence.independentShare}%`} detail={`independent · ${cc.evidence.total} items${cc.evidence.counts.DEMO ? " · includes demo" : ""}`} colour="var(--prov-imported)" href="/data" />
        <Reading label="Freshness" value={r.latest ? relativeAge(r.latest, now) : null} detail={`${r.fresh}/${cc.freshness.length} sources fresh`} colour="var(--good)" href="#freshness" />
        <Reading label="Signals · 7d" value={r.signals} detail={`${cc.risk.warnings7} warning${cc.risk.warnings7 === 1 ? "" : "s"}`} colour="var(--warn)" href="/signals" />
        <Reading label="Agents · 7d" value={cc.agents.last7} detail={latestRun ? `last: ${decisionWord(latestRun.verdictLabel ?? latestRun.status)}` : "no runs yet"} colour="var(--core)" href="/agents" />
        <Reading label="Risk flags" value={cc.risk.flagged.length} detail="AVOID / high risk" colour={cc.risk.flagged.length ? "var(--bad)" : "var(--subtle)"} href="#risk" />
        <Reading label="Portfolio" value={cc.portfolio.products} detail={`${cc.portfolio.demo ? `${cc.portfolio.demo} demo · ` : ""}${cc.portfolio.watched} watched`} colour="var(--subtle)" href="/history" />
      </dl>

      <div className="mt-2 grid grid-cols-3 gap-2 border-t border-border/70 px-2 pt-3 text-[10px] text-muted-foreground">
        <span><b className="block font-mono text-sm text-good">{decisions.SELL}</b>Sell</span>
        <span><b className="block font-mono text-sm text-info">{decisions.WATCH}</b>Watch</span>
        <span><b className="block font-mono text-sm text-warn">{decisions["RESEARCH REQUIRED"]}</b>Research required</span>
      </div>
      <details className="mt-3 border-t border-border/70 px-2 pt-3 text-[11px] text-muted-foreground">
        <summary className="cursor-pointer rounded-sm py-1 text-core"><Info className="mr-1.5 inline size-3" aria-hidden />How to read the core</summary>
        <p className="mt-2 leading-relaxed">From the centre: opportunity, confidence, evidence mix, then fresh sources. These are stored readings, not live activity. Opportunity and confidence cover {cc.radar.length} of {cc.portfolio.products} products; unscored products are excluded from the opportunity average. Fresh means updated within two days, not verified or complete.</p>
        <ul className="mt-2 space-y-1">
          {provenance.map(([key, colour]) => <li key={key} className="flex items-center gap-2"><span className="size-1.5 rounded-full" style={{ background: colour }} aria-hidden />{PROVENANCE_LABELS[key]}<span className="ml-auto font-mono">{cc.evidence.counts[key]}</span></li>)}
        </ul>
      </details>
    </Panel>
  );
}
