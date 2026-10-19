"use client";

import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { formatMoney } from "@/lib/domain/format";
import type { ListingDraft, MarketContext, ProductFacts } from "@/lib/intelligence/core";
import { draftFromGenerated, EBAY_TITLE_LIMIT, generateListing, scoreTitle } from "@/lib/intelligence/listing-studio";
import { ukTrustGuidance } from "@/lib/intelligence/uk-trust";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExplainedScoreView, Note, ReasonList } from "@/components/intelligence/shared";
import { BehaviouralPanel } from "@/components/intelligence/behavioural/behavioural-panel";
import { ReviewIntelligencePanel } from "@/components/intelligence/reviews/review-panel";
import { SaveListingDraft } from "@/components/listings/save-listing-draft";

const num = (s: string): number | null => {
  if (s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const tri = (v: boolean | null) => (v === null ? "" : v ? "yes" : "no");
const fromTri = (s: string): boolean | null => (s === "yes" ? true : s === "no" ? false : null);
const selectClass = "h-10 w-full rounded-md border border-input bg-surface-2/70 px-2 text-base sm:h-9 sm:text-sm focus-visible:border-core/60 focus-visible:ring-2 focus-visible:ring-core/30 focus-visible:outline-none";

function copy(text: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast.success("Copied"),
    () => toast.error("Couldn't copy — select the text instead"),
  );
}

/**
 * Listing Studio workspace: generated titles/description/specifics from the product's own
 * data, a live title checker, UK trust guidance, plus the Psychology and Reviews tabs that
 * work on the same draft.
 */
export function ListingStudio({ facts, market, currency, productId }: { facts: ProductFacts; market: MarketContext | null; currency: string; productId?: string }) {
  const generated = useMemo(() => generateListing(facts, market), [facts, market]);
  const [draft, setDraft] = useState<ListingDraft>(() => ({ ...draftFromGenerated(generated, facts, market), currency }));
  const out = useMemo(() => generateListing(facts, market, draft), [facts, market, draft]);
  const yourTitle = useMemo(() => scoreTitle(draft.title, facts, market), [draft.title, facts, market]);
  const trust = useMemo(() => ukTrustGuidance(draft, facts), [draft, facts]);
  const set = (patch: Partial<ListingDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const titles = [generated.titles.balanced, generated.titles.searchFocused, generated.titles.conversionFocused, ...generated.titles.alternates];

  return (
    <Tabs defaultValue="listing" className="space-y-4">
      <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
        <TabsTrigger value="listing">Listing</TabsTrigger>
        <TabsTrigger value="trust">UK trust</TabsTrigger>
        <TabsTrigger value="psychology">Psychology</TabsTrigger>
        <TabsTrigger value="reviews">Reviews</TabsTrigger>
      </TabsList>

      <TabsContent value="listing" className="space-y-6">
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground" data-testid="listing-scored-on">
            {draft.title.trim() ? <>Scores below are for <b className="text-foreground">your current title</b> and draft — each title option shows its own score.</> : <>Your title is empty, so it has no title score yet — pick a title option or type one below.</>}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="listing-scores">
            <ExplainedScoreView s={out.scores.title} />
            <ExplainedScoreView s={out.scores.completeness} />
            <ExplainedScoreView s={out.scores.searchRelevance} />
            <ExplainedScoreView s={out.scores.readability} />
          </div>
        </div>

        <section className="space-y-3">
          <h3 className="label-caps">Title options</h3>
          <ul className="space-y-2">
            {titles.map((t) => (
              <li key={`${t.style}-${t.text}`} className="rounded-md border border-border/70 bg-surface-1/50 p-3 transition-colors hover:border-border-strong">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="font-mono text-[10px] tracking-[0.08em] uppercase">{t.style}</Badge>
                  <span className="font-mono text-[11px] text-muted-foreground tabular">{t.length}/{EBAY_TITLE_LIMIT}</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular">score {t.score.score ?? "—"}</span>
                  <div className="ml-auto flex gap-1">
                    <Button type="button" size="sm" variant="ghost" onClick={() => copy(t.text)} aria-label="Copy title"><Copy /></Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ title: t.text })}>Use</Button>
                  </div>
                </div>
                <p className="mt-1.5 font-medium">{t.text}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t.rationale}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-2">
          <Label htmlFor="ls-title" className="label-caps text-core">Your title (checked live)</Label>
          <Input id="ls-title" value={draft.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} />
          <div className="h-1 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden>
            <div className={draft.title.length > EBAY_TITLE_LIMIT ? "h-full bg-bad" : draft.title.length >= EBAY_TITLE_LIMIT * 0.85 ? "h-full bg-good" : "h-full bg-core/70"} style={{ width: `${Math.min(100, (draft.title.length / EBAY_TITLE_LIMIT) * 100)}%` }} />
          </div>
          <p className={draft.title.length > EBAY_TITLE_LIMIT ? "font-mono text-[11px] text-bad tabular" : "font-mono text-[11px] text-muted-foreground tabular"} aria-live="polite">
            {draft.title.length}/{EBAY_TITLE_LIMIT} characters · TITLE SCORE {yourTitle.score ?? "—"} — {yourTitle.summary}
          </p>
          <details>
            <summary className="cursor-pointer font-mono text-[10.5px] tracking-[0.08em] text-core uppercase select-none">Why this title score</summary>
            <ReasonList reasons={yourTitle.reasons} className="mt-2" />
          </details>
          {productId ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <SaveListingDraft productId={productId} title={draft.title} price={draft.price ?? null} />
              <span className="text-xs text-muted-foreground">Saves this title{draft.price ? " and price" : ""} as a listing draft you can reopen, edit (description, item specifics, keywords, condition, postage, quantity, SKU), preview and export.</span>
            </div>
          ) : null}
        </section>

        {out.warnings.length ? (
          <section className="relative space-y-1.5 overflow-hidden rounded-md border border-warn/30 bg-warn/5 p-3 pl-4 before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-warn">
            <h3 className="label-caps text-warn">Missing information</h3>
            <ul className="space-y-1 text-sm">
              {out.warnings.map((w) => (
                <li key={w}>• {w}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="label-caps">Description</h3>
              <Button type="button" size="sm" variant="ghost" onClick={() => copy(generated.description.text)}><Copy /> Copy</Button>
            </div>
            <div className="space-y-3 rounded-md border border-border/70 bg-surface-1/50 p-3 text-sm">
              {generated.description.sections.map((s) => (
                <div key={s.heading}>
                  <div className="font-medium">{s.heading}</div>
                  <p className="whitespace-pre-line text-muted-foreground">{s.body}</p>
                </div>
              ))}
            </div>
            {generated.bullets.length ? (
              <>
                <h3 className="label-caps pt-2">Bullet points</h3>
                <ul className="space-y-1 text-sm">
                  {generated.bullets.map((b) => (
                    <li key={b}>• {b}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
          <section className="space-y-2">
            <h3 className="label-caps">Item specifics</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Specific</TableHead>
                  <TableHead>Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {generated.itemSpecifics.map((i) => (
                  <TableRow key={i.name}>
                    <TableCell className="text-sm">
                      {i.name}
                      {i.commonlyFilledByCompetitors ? <span className="ml-1 text-[10px] text-muted-foreground">(competitors fill this)</span> : null}
                    </TableCell>
                    <TableCell className={i.value ? "text-sm" : "text-sm text-warn"}>{i.value ?? "Missing — add it if you know it"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        </div>

        <div className="grid gap-4 rounded-md border border-border/70 bg-surface-1/40 p-3 md:grid-cols-3 md:divide-x md:divide-border/60 [&>section]:md:pl-4 [&>section:first-child]:md:pl-0">
          <section className="space-y-2">
            <h3 className="label-caps">Pricing</h3>
            <Badge variant={out.pricing.status === "RECOMMENDED" ? "good" : out.pricing.status === "TIGHT" ? "warn" : out.pricing.status === "BELOW_MIN_VIABLE" ? "bad" : "muted"}>{out.pricing.statusLabel}</Badge>
            <p className="text-sm">{out.pricing.summary}</p>
            {out.pricing.band ? (
              <p className="text-xs text-muted-foreground">
                Band {formatMoney(out.pricing.band.low, currency)} – {formatMoney(out.pricing.band.high, currency)}
              </p>
            ) : null}
            {out.pricing.warnings.map((w) => (
              <p key={w} className="text-xs text-warn">{w}</p>
            ))}
          </section>
          <section className="space-y-2">
            <h3 className="label-caps">Postage</h3>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {out.postage.map((p) => (
                <li key={p}>• {p}</li>
              ))}
            </ul>
          </section>
          <section className="space-y-2">
            <h3 className="label-caps">Returns</h3>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {out.returns.map((p) => (
                <li key={p}>• {p}</li>
              ))}
            </ul>
          </section>
        </div>
        {out.sellingPoints.length ? (
          <section className="space-y-2">
            <h3 className="label-caps">Key selling points (from your product data)</h3>
            <ul className="space-y-1 text-sm">
              {out.sellingPoints.map((p) => (
                <li key={p}>• {p}</li>
              ))}
            </ul>
          </section>
        ) : null}
      </TabsContent>

      <TabsContent value="trust" className="space-y-5">
        <Note>Legitimate trust signals only. Never imply UK stock or UK dispatch unless it&apos;s true, and never add badges you haven&apos;t been awarded.</Note>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="ut-loc" className="text-xs">Item location (country code)</Label>
            <Input id="ut-loc" value={draft.itemLocationCountry ?? ""} maxLength={2} placeholder="e.g. GB, CN" onChange={(e) => set({ itemLocationCountry: e.target.value.toUpperCase() || null })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ut-dispatch" className="text-xs">Dispatch time (days)</Label>
            <Input id="ut-dispatch" type="number" min={0} value={draft.dispatchDays ?? ""} onChange={(e) => set({ dispatchDays: num(e.target.value) })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ut-tracked" className="text-xs">Tracked postage</Label>
            <select id="ut-tracked" className={selectClass} value={tri(draft.trackedPostage)} onChange={(e) => set({ trackedPostage: fromTri(e.target.value) })}>
              <option value="">Not set</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ut-returns" className="text-xs">Returns accepted</Label>
            <select id="ut-returns" className={selectClass} value={tri(draft.returnsAccepted)} onChange={(e) => set({ returnsAccepted: fromTri(e.target.value) })}>
              <option value="">Not set</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ut-window" className="text-xs">Returns window (days)</Label>
            <Input id="ut-window" type="number" min={0} value={draft.returnWindowDays ?? ""} onChange={(e) => set({ returnWindowDays: num(e.target.value) })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ut-images" className="text-xs">Number of photos</Label>
            <Input id="ut-images" type="number" min={0} value={draft.imageCount ?? ""} onChange={(e) => set({ imageCount: num(e.target.value) })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ut-price" className="text-xs">Your price</Label>
            <Input id="ut-price" type="number" min={0} step="0.01" value={draft.price ?? ""} onChange={(e) => set({ price: num(e.target.value) })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ut-postage" className="text-xs">Postage charged (0 = free)</Label>
            <Input id="ut-postage" type="number" min={0} step="0.01" value={draft.postagePrice ?? ""} onChange={(e) => set({ postagePrice: num(e.target.value) })} />
          </div>
        </div>
        <ExplainedScoreView s={trust.score} />
        {trust.warnings.length ? (
          <ul className="space-y-1 rounded-md border border-bad/30 bg-bad/5 p-3 text-sm">
            {trust.warnings.map((w) => (
              <li key={w}>• {w}</li>
            ))}
          </ul>
        ) : null}
        <ul className="space-y-2">
          {trust.recommendations.map((r) => (
            <li key={r.id} className="rounded-md border border-border/70 bg-surface-1/50 p-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={r.status === "ok" ? "good" : r.status === "missing" ? "warn" : "muted"} className="text-[10px] uppercase">{r.status === "ok" ? "in place" : r.status === "missing" ? "missing" : "not set"}</Badge>
                <span className="font-medium">{r.title}</span>
              </div>
              <p className="mt-1 text-muted-foreground">{r.detail}</p>
            </li>
          ))}
        </ul>
      </TabsContent>

      <TabsContent value="psychology">
        <BehaviouralPanel draft={draft} market={market} />
      </TabsContent>

      <TabsContent value="reviews">
        <ReviewIntelligencePanel market={market} draft={draft} />
      </TabsContent>
    </Tabs>
  );
}
