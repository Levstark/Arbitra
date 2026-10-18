import Link from "next/link";
import { ExternalLink, PcCase, Target } from "lucide-react";
import { formatMoney } from "@/lib/domain/format";
import { Panel } from "@/components/system/panel";
import { Note } from "@/components/intelligence/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { COMPETITION_LABELS, DEMAND_LABELS, type CompetitionLevel, type DemandLevel } from "@/lib/market/types";
import type { SellerProduct } from "@/lib/market/seller-products";
import type { SellerMarketView } from "@/lib/services/market/seller-market-service";
import type { CapabilityRoute, SellerResearchRoute } from "@/lib/providers/router";

/**
 * "Find this seller's winning products" — the public-page path. The user opens the seller's
 * active and sold search pages; the Browser Companion captures the rows; this panel shows what
 * was found, ranked by evidence and demand. The official eBay API is used only when it's already
 * connected, and the panel says which source each capability actually uses.
 */

const DEMAND_TONE: Record<DemandLevel, "good" | "ok" | "warn" | "muted"> = {
  VERY_HIGH: "good",
  HIGH: "good",
  MODERATE: "ok",
  LOW: "warn",
  VERY_LOW: "muted",
};
const COMPETITION_TONE: Record<CompetitionLevel, "good" | "ok" | "warn" | "bad"> = { LOW: "good", MODERATE: "ok", HIGH: "warn", VERY_HIGH: "bad" };

const demandText = (p: SellerProduct) => (p.demandLevel ? `${p.demandAtLeast ? "at least " : ""}${DEMAND_LABELS[p.demandLevel]}` : "Not measured yet");
const evidenceText: Record<SellerProduct["evidence"], string> = { OBSERVED_SOLD: "Observed sales", OBSERVED_ACTIVE: "Active only" };

function SourceLine({ route }: { route: CapabilityRoute }) {
  const primary = route.options.find((o) => o.source === route.primary);
  return (
    <li className="flex items-center gap-2">
      <Badge variant="muted">{route.capability.replace(/_/g, " ")}</Badge>
      {primary ? <span className="text-foreground">{primary.label}</span> : <span className="text-muted-foreground">Needs a source</span>}
      {primary ? <span className="text-muted-foreground">— {primary.why}</span> : null}
    </li>
  );
}

function Step({ n, label, href, detail }: { n: number; label: string; href: string | null; detail: string }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-core/40 bg-core/10 font-mono text-[11px] text-core">{n}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium">{label}</span>
          {href ? (
            <Button asChild variant="ghost" size="sm" className="h-6 px-1.5 text-core">
              <a href={href} target="_blank" rel="noopener noreferrer">
                Open on eBay <ExternalLink className="size-3" aria-hidden />
              </a>
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </li>
  );
}

export function SellerWinningProducts({ view, route, currency }: { view: SellerMarketView; route: SellerResearchRoute; currency: string }) {
  const { links, research } = view;
  const products = research?.products ?? [];
  return (
    <Panel
      label="Find this seller's winning products"
      icon={Target}
      tone="core"
      title={view.seller ? `What ${view.seller} sells — from public pages` : undefined}
      meta={research ? <span className="font-mono tabular">{products.length} product{products.length === 1 ? "" : "s"}</span> : null}
    >
      {view.error ? (
        <Note>{view.error} Enter the seller&apos;s eBay username exactly as it appears on their listings.</Note>
      ) : (
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs text-muted-foreground">
              Open these public pages (no sign-in) while the Browser Companion is set up — it captures the rows automatically. Arbitra reads nothing private and never fills in a missing sold figure.
            </p>
            <ul className="space-y-2">
              <Step n={1} label="Open the seller's sold results" href={links?.sold ?? null} detail="Ended listings, most recent first — the dated sales this panel counts." />
              <Step n={2} label="Open the seller's active listings" href={links?.active ?? null} detail="What they're selling right now — used for competition, never as sales." />
              <Step n={3} label="Capture them with the Browser Companion" href={null} detail="The Companion must be connected to your account. If it isn't yet, visit the Browser Companion page to set it up." />
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button asChild variant="secondary" size="sm">
                <Link href="/companion">
                  <PcCase /> Set up the Browser Companion
                </Link>
              </Button>
              {links ? (
                <Button asChild variant="ghost" size="sm">
                  <a href={links.profile} target="_blank" rel="noopener noreferrer">
                    Seller profile <ExternalLink className="size-3" aria-hidden />
                  </a>
                </Button>
              ) : null}
            </div>
          </div>

          <details className="rounded-md border border-border/70 bg-surface-1/50 p-3">
            <summary className="min-h-11 cursor-pointer text-sm">Evidence sources</summary>
            <p className="mb-2 text-xs text-muted-foreground">{route.summary}</p>
            <ul className="space-y-1.5 text-xs">
              <SourceLine route={route.profile} />
              <SourceLine route={route.activeListings} />
              <SourceLine route={route.soldResults} />
            </ul>
          </details>

          {research ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground tabular">
              <span>{research.capturedPages} page{research.capturedPages === 1 ? "" : "s"} captured</span>
              <span>{research.captureDays} day{research.captureDays === 1 ? "" : "s"}</span>
              <span>{research.soldRows} sold row{research.soldRows === 1 ? "" : "s"}</span>
              <span>{research.activeRows} active row{research.activeRows === 1 ? "" : "s"}</span>
              <span>{research.totalSoldEvents} dated sale{research.totalSoldEvents === 1 ? "" : "s"}</span>
            </div>
          ) : null}

          {products.length ? (
            <>
              {/* phone: one card per product */}
              <ul className="space-y-2 sm:hidden">
                {products.map((p) => (
                  <li key={p.id} className="rounded-md border border-border/70 bg-surface-1/50 p-3 text-sm">
                    <div className="line-clamp-2 text-[13px] font-medium">{p.title}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Badge variant={p.evidence === "OBSERVED_SOLD" ? "good" : "muted"}>{evidenceText[p.evidence]}</Badge>
                      {p.demandLevel ? <Badge variant={DEMAND_TONE[p.demandLevel]}>{demandText(p)}</Badge> : null}
                      {p.competitionLevel ? <Badge variant={COMPETITION_TONE[p.competitionLevel]}>{COMPETITION_LABELS[p.competitionLevel]} competition</Badge> : null}
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px] tabular">
                      <div><dt className="inline">Sold 30d: </dt><dd className="inline">{p.soldIn30}</dd></div>
                      <div><dt className="inline">Observed: </dt><dd className="inline">{p.soldObserved}</dd></div>
                      <div><dt className="inline">Active: </dt><dd className="inline">{p.activeListings}</dd></div>
                      <div><dt className="inline">Typical: </dt><dd className="inline">{formatMoney(p.typicalSoldPrice ?? p.typicalAskingPrice, currency)}</dd></div>
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="hidden rounded-md border border-border/70 sm:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-[240px]">Product</TableHead>
                      <TableHead>Evidence</TableHead>
                      <TableHead>Demand</TableHead>
                      <TableHead>Sold 30d</TableHead>
                      <TableHead>Observed</TableHead>
                      <TableHead>Active</TableHead>
                      <TableHead>Typical sold</TableHead>
                      <TableHead>Competition</TableHead>
                      <TableHead>Last sale</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {products.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="whitespace-normal">
                          <span className="line-clamp-2 text-[13px]">{p.title}</span>
                          {p.soldSharePct !== null ? <div className="text-[11px] text-muted-foreground">{p.soldSharePct}% of observed sales</div> : null}
                        </TableCell>
                        <TableCell>
                          <Badge variant={p.evidence === "OBSERVED_SOLD" ? "good" : "muted"}>{evidenceText[p.evidence]}</Badge>
                        </TableCell>
                        <TableCell>{p.demandLevel ? <Badge variant={DEMAND_TONE[p.demandLevel]}>{demandText(p)}</Badge> : <span className="text-xs text-muted-foreground italic">Not measured yet</span>}</TableCell>
                        <TableCell className="font-mono tabular">{p.soldIn30}</TableCell>
                        <TableCell className="font-mono tabular">{p.soldObserved}</TableCell>
                        <TableCell className="font-mono tabular">{p.activeListings}</TableCell>
                        <TableCell className="font-mono tabular">{formatMoney(p.typicalSoldPrice ?? p.typicalAskingPrice, currency)}</TableCell>
                        <TableCell>{p.competitionLevel ? <Badge variant={COMPETITION_TONE[p.competitionLevel]}>{COMPETITION_LABELS[p.competitionLevel]}</Badge> : <span className="text-xs text-muted-foreground italic">—</span>}</TableCell>
                        <TableCell className="text-muted-foreground">{p.lastSoldAt ? new Date(p.lastSoldAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {research?.limitations.length ? (
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {research.limitations.map((l) => (
                    <li key={l}>• {l}</li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <Note>
              No captures for this seller yet. Open the sold results and active listings above and capture them with the Browser Companion — products will appear here, strongest first, as soon as the pages are stored.
            </Note>
          )}
        </div>
      )}
    </Panel>
  );
}
