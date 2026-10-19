"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Ellipsis, Loader2, Search } from "lucide-react";
import { DECISION_LABELS } from "@/lib/analyst/decision";
import { DEMAND_LABELS } from "@/lib/market/types";
import { OPPORTUNITY_LABELS, OPPORTUNITY_TONE, SOURCE_KIND_LABELS, type OpportunityLabel } from "@/lib/opportunity/labels";
import type { RadarCandidate, RadarResult } from "@/lib/opportunity/radar";
import { Chip, VerdictChip } from "@/components/system/verdict";
import { ProductImage } from "@/components/product/product-image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Filter = "ALL" | Exclude<OpportunityLabel, "REJECTED">;
const FILTERS: Filter[] = ["ALL", "STRONG_OPPORTUNITY", "PROMISING", "WATCH", "NEEDS_RESEARCH"];
const SCOPE_TEXT = { product_search: "your product's eBay research", broad_search: "an eBay search you captured", one_seller: "one seller's sales", search_level: "search-level, not this exact item" } as const;

const money = (n: number | null | undefined, currency = "GBP") => (n === null || n === undefined ? null : new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(n));

async function post(body: Record<string, unknown>) {
  const r = await fetch("/api/opportunities", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message ?? "That didn't work — try again.");
  return data;
}

function Row({ label, value, sub, muted }: { label: string; value: string; sub?: string | null; muted?: boolean }) {
  return (
    <div className="flex min-h-9 items-baseline justify-between gap-4 border-b border-border/40 py-1.5 last:border-0">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className={cn("text-sm font-semibold break-words", muted && "font-normal text-muted-foreground")}>{value}</span>
        {sub ? <span className="block text-[11px] leading-snug text-muted-foreground">{sub}</span> : null}
      </dd>
    </div>
  );
}

function CandidateCard({ c, onAction, busy }: { c: RadarCandidate; onAction: (c: RadarCandidate, action: "promote" | "reject" | "restore") => void; busy: boolean }) {
  const currency = c.supplier?.currency ?? "GBP";
  const demand = c.demand
    ? c.demand.soldIn30 !== null && (c.demand.scope === "search_level" || (c.demand.soldObserved ?? 0) > 0)
      ? `${c.demand.atLeast ? "≥ " : ""}${c.demand.soldIn30} / 30 days${c.demand.level ? ` · ${DEMAND_LABELS[c.demand.level]}` : ""}`
      : "No dated sales seen"
    : "Not measured yet";
  const profit = c.product?.netProfit ?? c.profit?.net ?? null;
  const left = [!c.product && c.profit?.excludesSupplierDelivery ? "supplier delivery" : null, (c.product ? c.product.excludesPostage : c.profit?.excludesPostage) ? "your postage" : null].filter(Boolean);
  const profitValue = profit !== null ? money(profit, currency)! : c.product ? "Not calculated yet" : "Needs both prices";
  const profitSub = profit !== null ? (left.length ? `before ${left.join(" and ")}` : null) : c.product?.missing.length ? `needs ${c.product.missing.slice(0, 2).join(", ").toLowerCase()}` : null;
  const kinds = [...new Set(c.sources.map((s) => s.kind))];
  return (
    <article className="surface-panel flex min-w-0 flex-col gap-3 rounded-xl p-4" data-testid="radar-card" data-label={c.label} id={`candidate-${encodeURIComponent(c.id)}`}>
      <div className="flex gap-3">
        <div className="size-16 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-surface-1 p-1">
          <ProductImage src={c.imageUrl} alt={c.title} size={72} className="size-full rounded object-contain" />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <h3 className="line-clamp-2 text-sm leading-snug font-semibold break-words" data-testid="radar-title">
            {c.href ? <Link href={c.href} className="hover:underline">{c.title}</Link> : c.title}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <VerdictChip verdict={OPPORTUNITY_LABELS[c.label]} tone={OPPORTUNITY_TONE[c.label]} size="md" data-testid="radar-label" />
            <span className="font-mono text-[10.5px] tracking-wide text-muted-foreground" data-testid="radar-decision">Decision: {DECISION_LABELS[c.decision]}</span>
            {c.monitoring ? <Chip tone="info">{c.monitoring}</Chip> : null}
            {c.isDemo ? <Chip tone="warn">DEMO</Chip> : null}
          </div>
        </div>
      </div>
      <dl>
        <Row label="Demand" value={demand} sub={c.demand ? `From ${SCOPE_TEXT[c.demand.scope]}` : null} muted={!c.demand || (c.demand.soldObserved ?? 0) === 0} />
        <Row label="Typical sold price" value={money(c.soldPrice?.value, currency) ?? "Not captured yet"} sub={c.soldPrice && !c.soldPrice.includesPostage ? "item price — buyers' postage not shown" : null} muted={!c.soldPrice} />
        <Row label="Supplier price" value={c.supplier?.price !== null && c.supplier?.price !== undefined ? `${money(c.supplier.price, currency)} · ${c.supplier.name}` : "Not captured yet"} sub={c.supplier?.stock === "out_of_stock" ? "out of stock when seen" : null} muted={c.supplier?.price === null || c.supplier?.price === undefined} />
        <Row label="Est. profit" value={profitValue} sub={profitSub} muted={profit === null} />
      </dl>
      {c.why.length ? (
        <ul className="space-y-1 text-xs leading-snug" data-testid="radar-why">
          {c.why.map((w) => (
            <li key={w} className="flex gap-2">
              <span className="mt-[6px] size-1 shrink-0 rounded-full bg-core" aria-hidden />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-[11px] text-muted-foreground">Seen in: {kinds.map((k) => SOURCE_KIND_LABELS[k]).join(" · ")}</p>
      <div className="mt-auto flex items-center gap-2">
        {c.next.kind === "OPEN_PRODUCT" && c.href ? (
          <Button asChild className="min-h-11 flex-1">
            <Link href={c.href} data-testid="radar-open">Open product</Link>
          </Button>
        ) : c.next.kind === "RESTORE" ? (
          <Button variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={() => onAction(c, "restore")} data-testid="radar-restore">
            Restore
          </Button>
        ) : (
          <Button className="min-h-11 flex-1" disabled={busy} onClick={() => onAction(c, "promote")} data-testid="radar-research">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Research this product
          </Button>
        )}
        {c.next.kind !== "RESTORE" ? (
          <details className="relative shrink-0">
            <summary className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-core [&::-webkit-details-marker]:hidden" aria-label={`More for ${c.title}`} data-testid="radar-more">
              <Ellipsis className="size-4" aria-hidden />
            </summary>
            <div className="absolute right-0 bottom-full z-30 mb-2 flex w-60 max-w-[calc(100vw-3rem)] flex-col gap-1 rounded-lg border border-border-strong bg-card p-2 shadow-lg">
              {c.links && !c.supplier ? (
                <a className="flex min-h-11 items-center gap-1 rounded px-2 text-sm hover:bg-surface-2" href={c.links.amazonSearch} target="_blank" rel="noopener noreferrer">
                  Find the supplier price <ArrowUpRight className="size-3.5" aria-hidden />
                </a>
              ) : null}
              {c.links ? (
                <a className="flex min-h-11 items-center gap-1 rounded px-2 text-sm hover:bg-surface-2" href={c.links.ebaySold} target="_blank" rel="noopener noreferrer">
                  Check eBay sold results <ArrowUpRight className="size-3.5" aria-hidden />
                </a>
              ) : null}
              <button type="button" className="flex min-h-11 items-center rounded px-2 text-left text-sm text-bad hover:bg-surface-2" disabled={busy} onClick={() => onAction(c, "reject")} data-testid="radar-reject">
                Not interested
              </button>
            </div>
          </details>
        ) : null}
      </div>
    </article>
  );
}

export function FindMore({ open }: { open: boolean }) {
  const [q, setQ] = useState("");
  const kw = q.trim();
  const sold = kw ? `https://www.ebay.co.uk/sch/i.html?_nkw=${encodeURIComponent(kw).replace(/%20/g, "+")}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240` : null;
  return (
    <details open={open} className="surface-panel rounded-xl p-4" data-testid="radar-find-more">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-core">Find more opportunities</summary>
      <ol className="mt-2 space-y-4 text-sm">
        <li className="space-y-2">
          <p className="font-medium">1. Search eBay sold listings for a product type</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="radar-keyword">Product type or keyword</label>
            <Input id="radar-keyword" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. extension lead, wall clock" maxLength={120} data-testid="radar-keyword" />
            <Button asChild className="min-h-11 shrink-0" disabled={!sold}>
              <a href={sold ?? undefined} aria-disabled={!sold} onClick={(e) => { if (!sold) e.preventDefault(); }} target="_blank" rel="noopener noreferrer" data-testid="radar-open-ebay">
                <Search className="size-4" aria-hidden /> Open eBay sold results
              </a>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Press the Arbitra Companion on the results page. Every product on it is grouped, matched and ranked here.</p>
        </li>
        <li className="space-y-1">
          <p className="font-medium">2. See what a successful seller sells</p>
          <Link href="/sellers" className="inline-flex min-h-11 items-center text-core underline underline-offset-4">Open Seller Intelligence</Link>
        </li>
        <li className="space-y-1">
          <p className="font-medium">3. Capture a supplier list</p>
          <a href="https://www.amazon.co.uk/gp/bestsellers" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-core underline underline-offset-4" data-testid="radar-open-bestsellers">
            Open Amazon UK Best Sellers <ArrowUpRight className="size-3.5" aria-hidden />
          </a>
          <p className="text-xs text-muted-foreground">Pick a category (or search Amazon) and press the Companion on the list. Every priced product lands here and is matched to eBay demand Arbitra has seen. Amazon&apos;s ranking is never counted as eBay sales.</p>
        </li>
      </ol>
    </details>
  );
}

export function RadarView({ radar }: { radar: RadarResult }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return radar.candidates.filter((c) => (filter === "ALL" || c.label === filter) && (!q || c.title.toLowerCase().includes(q)));
  }, [radar.candidates, filter, query]);

  const onAction = async (c: RadarCandidate, action: "promote" | "reject" | "restore") => {
    setBusyId(c.id);
    setError(null);
    try {
      if (action === "promote") {
        const out = await post({ action, id: c.id });
        router.push(out.href);
        return;
      }
      await post(action === "reject" ? { action, id: c.id, keys: c.keys.slice(0, 80), title: c.title } : { action, id: c.id, keys: c.keys.slice(0, 80) });
      startTransition(() => router.refresh());
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work — try again.");
    } finally {
      setBusyId(null);
    }
  };

  const total = radar.candidates.length;
  return (
    <section className="space-y-4" aria-label="Opportunity Radar" data-testid="radar">
      <nav aria-label="Filter opportunities" className="flex flex-wrap gap-2" data-testid="radar-counts">
        {FILTERS.map((f) => {
          const n = f === "ALL" ? total : radar.counts[f];
          // only groups that have something in them (fewer buttons, nothing to scan past)
          if (f !== "ALL" && n === 0 && filter !== f) return null;
          return (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              data-testid={`radar-filter-${f}`}
              className={cn("inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-xs font-semibold tracking-wide", filter === f ? "border-core/60 bg-core/10 text-foreground" : "border-border text-muted-foreground hover:bg-surface-2")}
            >
              <span className="font-mono tabular-nums">{n}</span> {f === "ALL" ? "ALL" : OPPORTUNITY_LABELS[f]}
            </button>
          );
        })}
      </nav>
      {total > 6 ? (
        <div className="max-w-sm">
          <label className="sr-only" htmlFor="radar-search">Search opportunities</label>
          <Input id="radar-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search opportunities…" />
        </div>
      ) : null}
      {error ? <p role="alert" className="rounded-md border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">{error}</p> : null}
      <p role="status" className="sr-only">{shown.length} opportunities shown</p>
      {shown.length ? (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3" data-testid="radar-list">
          {shown.map((c) => (
            <CandidateCard key={c.id} c={c} onAction={onAction} busy={busyId === c.id} />
          ))}
        </div>
      ) : (
        <div className="surface-panel rounded-xl p-6" data-testid="radar-empty">
          <p className="font-medium">{total ? "Nothing in this group yet." : "No opportunities yet."}</p>
          <p className="mt-1 text-sm text-muted-foreground">{total ? "Try another filter." : "Capture an eBay sold search, a seller's pages or a supplier product with the Companion — Arbitra groups, matches and ranks them here."}</p>
        </div>
      )}
      {radar.weakHidden ? <p className="text-xs text-muted-foreground" data-testid="radar-weak">{radar.weakHidden} one-off listing{radar.weakHidden === 1 ? "" : "s"} with no repeat sales and no supplier left out.</p> : null}
      {radar.rejected.length ? (
        <details className="surface-panel rounded-xl p-4" data-testid="radar-rejected">
          <summary className="min-h-11 cursor-pointer py-2 text-sm text-muted-foreground">Rejected ({radar.rejected.length})</summary>
          <ul className="mt-2 divide-y divide-border/50">
            {radar.rejected.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm font-medium break-words">{c.href ? <Link href={c.href} className="hover:underline">{c.title}</Link> : c.title}</p>
                  <p className="text-xs text-muted-foreground">{c.rejectedReason}</p>
                </div>
                {c.userRejected ? (
                  <Button variant="outline" className="min-h-11 shrink-0" disabled={busyId === c.id} onClick={() => onAction(c, "restore")} data-testid="radar-restore">
                    Restore
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <ul className="space-y-1 text-[11px] leading-snug text-muted-foreground" data-testid="radar-limits">
        {radar.limitations.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </section>
  );
}
