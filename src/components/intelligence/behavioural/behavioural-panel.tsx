"use client";

import { useMemo } from "react";
import { analyseBehaviour } from "@/lib/intelligence/behavioural";
import type { ListingDraft, MarketContext } from "@/lib/intelligence/core";
import { Badge } from "@/components/ui/badge";
import { ExplainedScoreView, Note } from "@/components/intelligence/shared";

/** CONVERSION PSYCHOLOGY vs SEARCH VISIBILITY for the working draft — kept clearly separate. */
export function BehaviouralPanel({ draft, market }: { draft: ListingDraft; market: MarketContext | null }) {
  const a = useMemo(() => analyseBehaviour(draft, market), [draft, market]);
  return (
    <div className="space-y-5">
      <Note>{a.disclaimer}</Note>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Conversion psychology score</div>
          <ExplainedScoreView s={a.conversionPsychology} />
        </div>
        <div className="space-y-2">
          <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Search visibility (separate)</div>
          <ExplainedScoreView s={a.searchVisibility} />
        </div>
      </div>
      {a.warnings.length ? (
        <div className="space-y-2 rounded-lg border border-bad/30 bg-bad/5 p-3">
          <div className="text-xs font-semibold tracking-wide text-bad uppercase">Wording to remove or substantiate</div>
          <ul className="space-y-1.5 text-sm">
            {a.warnings.map((w) => (
              <li key={`${w.text}-${w.issue}`}>
                <span className="font-medium">&ldquo;{w.text}&rdquo;</span> <span className="text-muted-foreground">— {w.issue}. {w.suggestion}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="space-y-2">
        <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Sub-scores</div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {a.subScores.map((s) => (
            <ExplainedScoreView key={s.key} s={s} />
          ))}
        </div>
      </div>
      {a.recommendations.length ? (
        <div className="space-y-2">
          <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Ethical improvements</div>
          <ul className="space-y-2">
            {a.recommendations.map((r) => (
              <li key={r.id} className="rounded-lg border p-2.5 text-sm">
                <div className="flex items-center gap-2">
                  <Badge variant={r.priority === "high" ? "warn" : r.priority === "medium" ? "info" : "muted"} className="text-[10px] uppercase">{r.priority}</Badge>
                  <span className="font-medium">{r.title}</span>
                </div>
                <p className="mt-1 text-muted-foreground">{r.detail}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
