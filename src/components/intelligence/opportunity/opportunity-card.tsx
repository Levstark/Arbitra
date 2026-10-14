import Link from "next/link";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { CLASSIFICATION_GROUP_LABELS, CLASSIFICATION_META, type ClassificationCode } from "@/lib/intelligence/classification";
import { HISTORICAL_SALES_UNAVAILABLE } from "@/lib/intelligence/core";
import type { OpportunityIntelligence } from "@/lib/intelligence/opportunity";
import { PRODUCT_RISK_DISCLAIMER, PRODUCT_RISK_LABELS } from "@/lib/intelligence/product-risk";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScoreRing } from "@/components/metrics/score";
import { ConfidenceBadge, ExplainedScoreView, ReasonList } from "@/components/intelligence/shared";
import { EvidenceBadges } from "@/components/intelligence/evidence-badge";

export function ClassificationBadge({ code, className }: { code: string | null | undefined; className?: string }) {
  const meta = code && code in CLASSIFICATION_META ? CLASSIFICATION_META[code as ClassificationCode] : null;
  if (!meta) return <Badge variant="muted" className={className}>Not classified</Badge>;
  return (
    <Badge variant={meta.tone} className={className} title={CLASSIFICATION_GROUP_LABELS[meta.group]}>
      {meta.label}
    </Badge>
  );
}

/**
 * Commerce Intelligence summary for one product: the explainable OPPORTUNITY SCORE, its
 * SELL / INVESTIGATE vs AVOID / HIGH RISK classification and the six dimension scores.
 * Details stay collapsed so the product page doesn't get cluttered.
 */
export function OpportunityIntelligenceCard({ intel, productId, compact = false, scoresOnly = false }: { intel: OpportunityIntelligence; productId?: string; compact?: boolean; scoresOnly?: boolean }) {
  const c = intel.classification;
  const s = intel.scores;
  // On the product page the decision (SELL / WATCH / AVOID / RESEARCH REQUIRED) is shown once, at the
  // top; this card then only explains the scores behind it, so the two can never disagree.
  const headline = scoresOnly ? intel.headline.replace(new RegExp(`\\.?\\s*${c.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.?$`), ".") : intel.headline;
  return (
    <Card id="intelligence" className="scroll-mt-28">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {scoresOnly ? "Scores — why each one" : "Commerce intelligence"}
          {scoresOnly ? null : <ClassificationBadge code={c.code} />}
          <ConfidenceBadge confidence={intel.confidence} />
        </CardTitle>
        <CardDescription>{headline}</CardDescription>
        <EvidenceBadges badges={intel.evidenceBadges} className="pt-1" />
        {intel.importedEvidence.note ? <p className="text-xs text-muted-foreground">{intel.importedEvidence.note}</p> : null}
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <ScoreRing score={intel.opportunity.score} size={compact ? 92 : 108} />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-sm">{scoresOnly ? `Opportunity ${intel.opportunity.score === null ? "not scored" : `${intel.opportunity.score}/100`} — a weighted blend of the scores below. It is one input: the decision above also weighs evidence strength and missing facts.` : c.summary}</p>
            {intel.historicalSalesUnavailable ? (
              <div className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  <strong>{HISTORICAL_SALES_UNAVAILABLE}</strong> — demand isn&apos;t scored and the opportunity score is capped. Nothing has been estimated in its place.
                </span>
              </div>
            ) : null}
            <details>
              <summary className="cursor-pointer text-xs font-medium text-primary select-none">How the opportunity score is built</summary>
              <ReasonList reasons={intel.opportunity.reasons} className="mt-2" />
            </details>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <ExplainedScoreView s={s.demand} />
          <ExplainedScoreView s={s.competition} />
          <ExplainedScoreView s={s.profitability} />
          <ExplainedScoreView s={s.risk} />
          <ExplainedScoreView s={s.momentum} />
          <ExplainedScoreView s={s.dataConfidence} />
        </div>

        {c.concerns.length || c.supports.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="label-caps">Supporting evidence</div>
              {c.supports.length ? (
                <ul className="space-y-1 text-sm">
                  {c.supports.map((t) => (
                    <li key={t} className="text-good">• <span className="text-foreground">{t}</span></li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No strong supporting signals yet.</p>
              )}
            </div>
            <div className="space-y-2">
              <div className="label-caps">Concerns</div>
              {c.concerns.length ? (
                <ul className="space-y-1.5 text-sm">
                  {c.concerns.map((x) => (
                    <li key={`${x.code}-${x.evidenceId}`}>
                      <span className={x.severity === 3 ? "font-medium text-bad" : x.severity === 2 ? "font-medium text-warn" : "font-medium"}>{x.title}</span>
                      <span className="text-muted-foreground"> — {x.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No concerns detected on the evidence available.</p>
              )}
            </div>
          </div>
        ) : null}

        {c.checks.length && (c.code === "INVESTIGATE" || c.code === "HIGH_RISK" || c.code === "INSUFFICIENT_DATA") ? (
          <details>
            <summary className="cursor-pointer text-xs font-medium text-primary select-none">What to check next</summary>
            <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
              {c.checks.map((t) => (
                <li key={t}>• {t}</li>
              ))}
            </ul>
          </details>
        ) : null}

        {intel.productRisks.length ? (
          <details>
            <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-primary select-none">
              <ShieldAlert className="size-3.5" /> Product checks ({intel.productRisks.length})
            </summary>
            <ul className="mt-2 space-y-1.5 text-sm">
              {intel.productRisks.map((r) => (
                <li key={`${r.code}-${r.trigger}`}>
                  <Badge variant={r.severity === 3 ? "bad" : r.severity === 2 ? "warn" : "muted"} className="mr-1.5 text-[10px]">
                    {PRODUCT_RISK_LABELS[r.code]}
                  </Badge>
                  <span className="font-medium">{r.title}</span>
                  <span className="text-muted-foreground"> — {r.detail}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-muted-foreground">{PRODUCT_RISK_DISCLAIMER}</p>
          </details>
        ) : null}

        {productId ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs">
            <Link className="font-medium text-primary hover:underline" href={`/studio/listing?product=${productId}`}>Listing Studio</Link>
            <Link className="font-medium text-primary hover:underline" href={`/studio/bulk?product=${productId}`}>Bulk Listing Studio</Link>
            <Link className="font-medium text-primary hover:underline" href={`/studio/creative?product=${productId}`}>Creative Studio</Link>
            <Link className="font-medium text-primary hover:underline" href={`/autopsy?product=${productId}`}>Product Autopsy</Link>
            <Link className="font-medium text-primary hover:underline" href={`/calculator?product=${productId}`}>Profit Intelligence</Link>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
