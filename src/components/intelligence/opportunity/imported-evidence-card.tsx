import Link from "next/link";
import { ageDays, isStale, researchSold30, type ImportedEvidence } from "@/lib/intelligence/evidence";
import { TRENDS_CAVEAT } from "@/lib/ingestion/trends";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EvidenceBadgeView } from "@/components/intelligence/evidence-badge";

const money = (n: number | null, cur: string) => (n === null ? "—" : `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`);

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium tabular-nums">{value}</span>
    </div>
  );
}

/** Your imported data for this product, always with provenance; demo products show it without combining it. */
export function ImportedEvidenceCard({ evidence, applied, note, now = new Date() }: { evidence: ImportedEvidence | null; applied: boolean; note: string | null; now?: Date }) {
  if (!evidence) {
    return (
      <Card data-testid="imported-evidence">
        <CardHeader>
          <CardTitle className="text-base">Your imported data</CardTitle>
          <CardDescription>
            No Product Research, supplier capture, Google Trends export or own sales linked yet.{" "}
            <Link href="/data?tab=research" className="text-primary underline">
              Add data in the Data Inbox
            </Link>
            .
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  const { research: r, supplier: s, trend: t, ownSales: o } = evidence;
  const rv = evidence.reviews ?? null;
  const lst = evidence.listings ?? null;
  const ind = evidence.indicators ?? [];
  const ago = (iso: string) => {
    const d = Math.round(ageDays(iso, now));
    return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
  };
  return (
    <Card data-testid="imported-evidence">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Your imported data
          {applied ? <Badge variant="good">Combined into the scores</Badge> : <Badge variant="excellent">Shown only — not combined</Badge>}
        </CardTitle>
        <CardDescription>{note ?? "Historical values you supplied — as of their capture or report dates, never live."}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        {o ? (
          <div className="space-y-1.5 rounded-lg border border-good/30 bg-good/5 p-3">
            <EvidenceBadgeView badge="VERIFIED_OWN_SALES" />
            <Row label="Units sold (your store)" value={o.unitsTotal} />
            <Row label="Last 30 days of your data" value={o.units30 === null ? "not covered" : o.units30} />
            <Row label="Average price" value={money(o.avgPrice, o.currency)} />
            <Row label="Sales period" value={`${o.firstSaleAt.slice(0, 10)} → ${o.lastSaleAt.slice(0, 10)}`} />
          </div>
        ) : null}
        {r ? (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-surface-1/50 p-3">
            <div className="flex flex-wrap items-center gap-1">
              <EvidenceBadgeView badge="EBAY_PRODUCT_RESEARCH" />
              {isStale("research", r.observedAt, now) ? <Badge variant="warn" className="text-[10px]">stale</Badge> : null}
            </div>
            <Row label="Search" value={`“${r.query}”`} />
            <Row label="Average sold price" value={money(r.avgSoldPrice, r.currency)} />
            <Row label="Sell-through" value={r.sellThroughPct === null ? "—" : `${r.sellThroughPct}%`} />
            <Row label="Total sold" value={r.totalSold === null ? "—" : `${r.totalSold}${r.periodDays ? ` in ${r.periodDays} days (≈ ${researchSold30(r)}/30 days)` : ""}`} />
            <Row label="Sellers" value={r.sellerCount ?? "—"} />
            <Row label="Captured" value={ago(r.observedAt)} />
          </div>
        ) : null}
        {s ? (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-surface-1/50 p-3">
            <div className="flex flex-wrap items-center gap-1">
              <EvidenceBadgeView badge="SUPPLIER_OBSERVATION" />
              {isStale("supplier", s.observedAt, now) ? <Badge variant="warn" className="text-[10px]">stale</Badge> : null}
            </div>
            <Row label="Supplier" value={s.supplier} />
            <Row label="Price + postage" value={`${money(s.price, s.currency)}${s.postage ? ` + ${money(s.postage, s.currency)}` : ""}`} />
            <Row label="Stock" value={s.stockStatus.replace(/_/g, " ")} />
            <Row label="Delivery (max days)" value={s.deliveryDaysMax ?? "—"} />
            <Row label="Captured" value={ago(s.observedAt)} />
          </div>
        ) : null}
        {rv ? (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-surface-1/50 p-3" data-testid="evidence-reviews">
            <EvidenceBadgeView badge="DIRECTLY_OBSERVED" />
            <Row label="Reviews on" value={rv.sourceDomain} />
            <Row label="Average rating" value={rv.averageRating === null ? "—" : `${rv.averageRating.toFixed(1)}★`} />
            <Row label="Review count" value={rv.reviewCount === null ? "—" : rv.reviewCount.toLocaleString("en-GB")} />
            {rv.recurringProblems.length ? <Row label={`Recurring problems${rv.themesOrigin === "inferred" ? " (INFERRED)" : ""}`} value={rv.recurringProblems.slice(0, 3).join("; ")} /> : null}
            {rv.complaints.length ? <Row label={`Complaints${rv.themesOrigin === "inferred" ? " (INFERRED)" : ""}`} value={rv.complaints.slice(0, 3).join("; ")} /> : null}
            {rv.positiveThemes.length ? <Row label={`Buyers like${rv.themesOrigin === "inferred" ? " (INFERRED)" : ""}`} value={rv.positiveThemes.slice(0, 3).join("; ")} /> : null}
            <Row label="Captured" value={ago(rv.observedAt)} />
          </div>
        ) : null}
        {lst ? (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-surface-1/50 p-3" data-testid="evidence-listings">
            <EvidenceBadgeView badge="DIRECTLY_OBSERVED" />
            <Row label="Listings you viewed (30 days)" value={`${lst.count} from ${lst.sellers} seller${lst.sellers === 1 ? "" : "s"}`} />
            <Row label="Median asking price incl. postage" value={money(lst.medianTotalPrice, lst.currency)} />
            <Row label="Lowest" value={money(lst.lowestTotalPrice, lst.currency)} />
            <p className="text-[11px] text-muted-foreground">Asking prices from listings you captured — a sample, not sold prices or the whole market.</p>
          </div>
        ) : null}
        {ind.length ? (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-surface-1/50 p-3 md:col-span-2">
            <EvidenceBadgeView badge="DIRECTLY_OBSERVED" />
            {ind.map((i) => (
              <Row key={`${i.text}-${i.sourceDomain}`} label={`Visible on ${i.sourceDomain}`} value={`“${i.text}”`} />
            ))}
            <p className="text-[11px] text-muted-foreground">Public page indicators, kept as text. Arbitra never converts them into sales figures.</p>
          </div>
        ) : null}
        {t ? (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-surface-1/50 p-3">
            <EvidenceBadgeView badge="GOOGLE_TRENDS" />
            <Row label="Keyword" value={`“${t.keyword}”${t.geo ? ` (${t.geo})` : ""}`} />
            <Row label="Direction" value={`${t.direction}${t.changePct !== null ? ` (${t.changePct >= 0 ? "+" : ""}${t.changePct}%)` : ""}`} />
            <Row label="Latest interest" value={t.latestValue ?? "—"} />
            <p className="text-[11px] text-muted-foreground">{TRENDS_CAVEAT}</p>
          </div>
        ) : null}
        <p className="text-xs md:col-span-2">
          <Link href="/data?tab=research" className="text-primary underline">
            Add a newer capture
          </Link>{" "}
          or use the{" "}
          <Link href="/companion" className="text-primary underline">
            Browser Companion
          </Link>{" "}
          — each capture becomes a new observation; earlier ones are kept.
        </p>
      </CardContent>
    </Card>
  );
}
