"use client";

import { useState } from "react";
import { crossAnalyse, type CrossInsight } from "@/lib/intelligence/cross-analysis";
import type { ListingDraft, MarketContext } from "@/lib/intelligence/core";
import { analyseReviews, parseReviews, reviewSections, type ReviewAnalysis } from "@/lib/intelligence/reviews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ConfidenceBadge, Note } from "@/components/intelligence/shared";

/**
 * Customer Review Intelligence + the review × listing cross-analysis. Runs entirely in the
 * browser on reviews the user pastes (nothing is uploaded or stored); themes only ever come
 * from that text.
 */
export function ReviewIntelligencePanel({ market, draft }: { market: MarketContext | null; draft: ListingDraft | null }) {
  const [raw, setRaw] = useState("");
  const [source, setSource] = useState("");
  const [result, setResult] = useState<{ analysis: ReviewAnalysis; insights: CrossInsight[]; skipped: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function run() {
    setError(null);
    if (!source.trim()) return setError("Say where these reviews come from (e.g. “Amazon reviews of my product”) so their provenance stays visible.");
    const parsed = parseReviews(raw, source.trim());
    if (!parsed.reviews.length) return setError("No reviews found — paste one review per line, separate reviews with a blank line, or paste a CSV with a text column.");
    const analysis = analyseReviews(parsed.reviews);
    setResult({ analysis, insights: crossAnalyse(analysis, market, draft), skipped: parsed.skipped });
  }

  return (
    <div className="space-y-5">
      <Note>
        Paste reviews you&apos;re allowed to use — for example reviews of your own product or your own eBay feedback. Analysis runs in your browser; nothing is uploaded or saved. Themes come only from the text you paste.
      </Note>
      <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
        <div className="space-y-1">
          <Label htmlFor="rv-text">Reviews</Label>
          <Textarea id="rv-text" rows={7} value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={"One review per line, blank-line separated, or CSV with a text/review column"} />
        </div>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="rv-source">Source (required)</Label>
            <Input id="rv-source" value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. Amazon reviews of my product" />
          </div>
          <Button type="button" onClick={run} disabled={!raw.trim()}>Analyse reviews</Button>
          {error ? <p className="text-xs text-bad">{error}</p> : null}
        </div>
      </div>

      {result ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              {result.analysis.totalReviews} review{result.analysis.totalReviews === 1 ? "" : "s"}
              {result.analysis.averageRating !== null ? ` · average ${result.analysis.averageRating.toFixed(1)}★` : ""}
              {result.skipped ? ` · ${result.skipped} skipped` : ""}
            </span>
            <ConfidenceBadge confidence={result.analysis.confidence} />
          </div>

          {result.insights.length ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Unmet buyer information needs</div>
              {result.insights.map((i) => (
                <div key={i.theme} className="space-y-1.5 rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="warn" className="text-[10px]">UNMET BUYER INFORMATION NEED</Badge>
                    <span className="font-medium">{i.label}</span>
                    <ConfidenceBadge confidence={i.confidence} prefix={null} />
                  </div>
                  <p><span className="text-muted-foreground">Customer evidence:</span> {i.customerEvidence.mentions} review{i.customerEvidence.mentions === 1 ? "" : "s"} ({Math.round(i.customerEvidence.share * 100)}%)</p>
                  <p><span className="text-muted-foreground">Competitor gap:</span> {i.competitorGap.detail}</p>
                  {i.draftCovers !== null ? <p><span className="text-muted-foreground">Your draft:</span> {i.draftCovers ? "already covers this" : "doesn't cover this yet"}</p> : null}
                  <p><span className="text-muted-foreground">Recommended improvement:</span> {i.recommendation}</p>
                  {i.customerEvidence.examples.length ? (
                    <ul className="space-y-0.5 text-xs text-muted-foreground">
                      {i.customerEvidence.examples.map((e) => (
                        <li key={e.reviewId}>&ldquo;{e.clippedStart ? "…" : ""}{e.snippet}{e.clippedEnd ? "…" : ""}&rdquo;</li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="text-[11px] text-muted-foreground">{i.caveat}</p>
                </div>
              ))}
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-2">
            {reviewSections(result.analysis).map((sec) => (
              <div key={sec.key} className="space-y-2 rounded-lg border p-3">
                <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{sec.label}</div>
                {sec.items.length ? (
                  <ul className="space-y-2 text-sm">
                    {sec.items.slice(0, 6).map((t) => (
                      <li key={`${sec.key}-${t.theme}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{t.label}</span>
                          <span className="text-xs text-muted-foreground">{t.mentions} mention{t.mentions === 1 ? "" : "s"}</span>
                          <ConfidenceBadge confidence={t.confidence} prefix={null} />
                        </div>
                        {t.examples.length ? (
                          <details>
                            <summary className="cursor-pointer text-[11px] text-primary select-none">Examples · {t.provenance.map((p) => `${p.source} (${p.count})`).join(", ")}</summary>
                            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                              {t.examples.map((e) => (
                                <li key={e.reviewId}>&ldquo;{e.clippedStart ? "…" : ""}{e.snippet}{e.clippedEnd ? "…" : ""}&rdquo;</li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">Nothing found in these reviews.</p>
                )}
              </div>
            ))}
          </div>
          {result.analysis.notes.map((n) => (
            <p key={n} className="text-xs text-muted-foreground">• {n}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
