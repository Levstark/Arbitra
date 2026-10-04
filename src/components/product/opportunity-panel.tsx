import { CheckCircle2, CircleAlert, ShieldCheck, ShieldAlert } from "lucide-react";
import type { AnalysisResult } from "@/lib/domain/analysis";
import { Card, CardContent } from "@/components/ui/card";
import { ScoreMeter, ScoreRing } from "@/components/metrics/score";
import { VerdictBadge } from "@/components/metrics/verdict-badge";
import { MatchBadge } from "@/components/metrics/match-badge";
import { cn } from "@/lib/utils";

export function OpportunityPanel({ result }: { result: AnalysisResult }) {
  const { scores, verdict, opportunity, dataConfidence } = result;
  return (
    <Card className="gap-6">
      <CardContent className="space-y-6">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Product opportunity</span>
          <span className="text-xs text-muted-foreground">Match confidence <MatchBadge score={result.matchConfidence} /></span>
        </div>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
          <ScoreRing score={opportunity} />
          <div className="flex-1 space-y-3">
            <VerdictBadge code={verdict.code} size="lg" />
            <p className="text-sm text-muted-foreground">{verdict.reason}</p>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <ScoreMeter label="Demand score" score={scores.demand.score} />
          <ScoreMeter label="Competition score" score={scores.competition.score} kind="lower-better" hint="lower is better" />
          <ScoreMeter label="Profit score" score={scores.profit.score} />
          <ScoreMeter label="Risk score" score={scores.risk.score} kind="lower-better" hint="lower is better" />
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wider text-good uppercase">Why</h3>
            {result.why.length ? (
              <ul className="space-y-1.5">
                {result.why.map((w) => (
                  <li key={w} className="flex gap-2 text-sm">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No strong positives found.</p>
            )}
          </div>
          <div className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wider text-warn uppercase">Risks</h3>
            {result.risks.length ? (
              <ul className="space-y-1.5">
                {result.risks.map((r) => (
                  <li key={r} className="flex gap-2 text-sm">
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No specific risks flagged — still verify stock and listing rules.</p>
            )}
          </div>
        </div>
        <DataConfidencePanel dc={dataConfidence} />
      </CardContent>
    </Card>
  );
}

export function DataConfidencePanel({ dc }: { dc: AnalysisResult["dataConfidence"] }) {
  const tone = dc.level === "HIGH" ? "text-good" : dc.level === "MEDIUM" ? "text-ok" : "text-bad";
  const Icon = dc.level === "LOW" ? ShieldAlert : ShieldCheck;
  return (
    <div className="rounded-lg border bg-muted/30 p-4">
      <div className="flex items-center gap-2">
        <Icon className={cn("size-4", tone)} />
        <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Data confidence</span>
        <span className={cn("ml-auto text-sm font-semibold tabular", tone)}>
          {dc.score}% {dc.level}
        </span>
      </div>
      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {dc.reasons.map((r) => (
          <li key={r.text} className="flex gap-2 text-xs">
            <span className={r.ok ? "text-good" : "text-warn"}>{r.ok ? "✓" : "⚠"}</span>
            <span className="text-muted-foreground">{r.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
