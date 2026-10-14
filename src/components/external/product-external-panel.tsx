"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2, Radar, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { api } from "@/lib/client-api";
import { display, type ExternalEvidenceItem } from "@/lib/external/evidence";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LABELS, SIGNAL_CLASS_LIMITS, type ConnectorStatusView, type LiveConnectorId } from "@/lib/external/types";
import { CompanyCheck } from "./company-check";
import { ConnectorStatusChip, ExternalFreshnessLabel, ago } from "./status-chip";

interface ProviderRun {
  provider: string;
  label: string;
  status: "saved" | "cached" | "unchanged" | "skipped" | "not_configured" | "rate_limited" | "error";
  message: string;
  warnings: string[];
}

const RUN_TONE: Record<ProviderRun["status"], "good" | "info" | "muted" | "warn" | "bad"> = { saved: "good", cached: "info", unchanged: "info", skipped: "muted", not_configured: "muted", rate_limited: "warn", error: "bad" };
const RUN_LABEL: Record<ProviderRun["status"], string> = { saved: "STORED", cached: "CACHED", unchanged: "UNCHANGED", skipped: "SKIPPED", not_configured: "NOT CONFIGURED", rate_limited: "RATE LIMITED", error: "ERROR" };

const ORDER: LiveConnectorId[] = ["youtube", "gdelt", "companies_house", "fx", "open_food_facts"];

/**
 * Product page → External intelligence. Shows the user's STORED external observations for this
 * product, grouped by provider, each with its provenance, freshness, raw value, interpretation and
 * limit. Refresh asks the server to collect again (each provider independent; missing / down /
 * rate-limited providers are reported, never fatal). Nothing here changes a score or a verdict.
 */
export function ProductExternalPanel({ productId, isDemo, query, hasBarcode, items, connectors, nowIso }: { productId: string; isDemo: boolean; query: string; hasBarcode: boolean; items: ExternalEvidenceItem[]; connectors: ConnectorStatusView[]; nowIso: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState<ProviderRun[] | null>(null);
  const now = new Date(nowIso);
  const status = (id: LiveConnectorId) => connectors.find((c) => c.id === id) ?? null;

  async function refresh() {
    setBusy(true);
    try {
      const out = await api<{ runs: ProviderRun[] }>("/api/external/refresh", { body: { productId } });
      setRuns(out.runs);
      const stored = out.runs.filter((r) => r.status === "saved").length;
      toast.success(stored ? `External context updated (${stored} source${stored === 1 ? "" : "s"})` : "External refresh finished — nothing new to store");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "External refresh failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      id="external"
      label="External intelligence"
      title="Outside context — never sales, demand or a guarantee"
      icon={Radar}
      tone="info"
      className="scroll-mt-28"
      data-testid="external-panel"
      actions={
        <Button variant="outline" size="sm" onClick={refresh} disabled={busy || isDemo} data-testid="external-refresh" title={isDemo ? "Demo products don't collect external data" : `Collect again for “${query}”`}>
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Refresh external
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Social interest, news attention, the UK company register, reference exchange rates and community product data for{" "}
          <span className="font-mono text-foreground">“{query}”</span>. These are context with their own limits — the analyst and agents cite them as <strong>EXTERNAL SOURCE</strong> evidence and never as sales or demand. Collected only when
          you press Refresh.
        </p>
        {isDemo ? (
          <p className="rounded-md border border-warn/30 bg-warn/[0.07] px-3 py-2 text-xs text-warn" data-testid="external-demo-note">
            DEMO product — external intelligence is only collected for your real products, so demo and real data are never mixed.
          </p>
        ) : null}

        <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Connector status">
          {ORDER.map((id) => {
            const c = status(id);
            return c ? (
              <li key={id} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>{c.label}</span>
                <ConnectorStatusChip status={c.status} />
              </li>
            ) : null;
          })}
        </ul>

        {runs ? (
          <ul className="space-y-1 rounded-md border border-border/70 bg-surface-2/40 px-3 py-2" aria-live="polite" data-testid="external-runs">
            {runs.map((r) => (
              <li key={r.provider} className="flex flex-wrap items-baseline gap-2 text-xs">
                <Badge variant={RUN_TONE[r.status]} className="font-mono">
                  {RUN_LABEL[r.status]}
                </Badge>
                <span className="font-medium">{r.label}</span>
                <span className="text-muted-foreground">{r.message}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="grid gap-3 lg:grid-cols-2">
          {ORDER.map((id) => (
            <ProviderBlock key={id} id={id} items={items.filter((i) => i.provider === id)} connector={status(id)} now={now} hasBarcode={hasBarcode} isDemo={isDemo} />
          ))}
        </div>

        {status("companies_house")?.status !== "NOT_CONFIGURED" ? (
          <div className="rounded-md border border-border/70 px-3 py-3">
            <h3 className="label-caps mb-2">Supplier company check</h3>
            <CompanyCheck configured productId={isDemo ? null : productId} compact />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function ProviderBlock({ id, items, connector, now, hasBarcode, isDemo }: { id: LiveConnectorId; items: ExternalEvidenceItem[]; connector: ConnectorStatusView | null; now: Date; hasBarcode: boolean; isDemo: boolean }) {
  const meta = EXTERNAL_PROVIDERS[id];
  const signal = meta.signalClass;
  const latest = items.reduce<ExternalEvidenceItem | null>((a, b) => (!a || b.capturedAt > a.capturedAt ? b : a), null);
  const empty = isDemo
    ? "Not collected — demo product."
    : connector?.status === "NOT_CONFIGURED"
      ? `Not configured — set ${connector.settings.join(", ")} in the server environment to collect this. Optional.`
      : id === "open_food_facts" && !hasBarcode
        ? "No barcode on this product — the food & drink lookup only runs for products with a valid EAN / UPC."
        : id === "fx"
          ? "Only collected when this product's supplier price is in another currency."
          : id === "companies_house"
            ? "No supplier company linked yet — use the company check below."
            : "Not collected for this product yet — press Refresh external.";
  if (!items.length && connector?.status === "NOT_CONFIGURED")
    return (
      <section className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md border border-dashed border-border/70 px-3 py-2 text-xs" aria-label={`${meta.label} observations`} data-testid={`external-block-${id}`}>
        <h3 className="font-semibold">{meta.label}</h3>
        <span className="text-muted-foreground">Not configured (optional) — set {connector.settings.join(", ")} on the server to collect it.</span>
      </section>
    );
  return (
    <section className="min-w-0 rounded-md border border-border/70 px-3 py-2.5" aria-label={`${meta.label} observations`} data-testid={`external-block-${id}`}>
      <header className="mb-1.5 flex flex-wrap items-center gap-2">
        <h3 className="text-[13px] font-semibold">{meta.label}</h3>
        {signal ? <span className="label-caps">{SIGNAL_CLASS_LABELS[signal]}</span> : null}
        {latest ? <ExternalFreshnessLabel freshness={latest.freshness} className="ml-auto" /> : null}
      </header>
      {items.length ? (
        <div className="space-y-2">
          <p className="text-[10.5px] text-subtle">
            {meta.provenanceLabel} · fetched {ago(latest?.capturedAt, now)}
          </p>
          <ul className="space-y-1.5">
            {items.map((i) => (
              <li key={i.id} className="text-xs" data-testid="external-observation">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-muted-foreground">{i.metricLabel}</span>
                  <span className="font-mono font-medium">{display(i)}</span>
                  {typeof i.rawValue === "number" && typeof i.previousValue === "number" && i.previousCapturedAt ? (
                    <span className="text-[11px] text-subtle">
                      prev {i.previousValue.toLocaleString("en-GB")} on {i.previousCapturedAt.slice(0, 10)}
                    </span>
                  ) : null}
                  <Badge variant="muted" className="font-mono text-[10px]">
                    {i.origin === "observed" ? "OBSERVED" : "INFERRED"}
                  </Badge>
                  <span className="text-[10.5px] text-subtle">conf {Math.round(i.confidence * 100)}%</span>
                </div>
                {i.signalClass === "fx_reference" && i.observedAt ? <p className="text-[11px] text-muted-foreground">Rate dated {i.observedAt.slice(0, 10)}</p> : null}
                {i.missingFields.length ? <p className="text-[11px] text-warn">Missing: {i.missingFields.join(", ")}</p> : null}
              </li>
            ))}
          </ul>
          {latest ? <p className="text-[11px] leading-relaxed text-muted-foreground">{latest.interpretation}</p> : null}
          <Extras id={id} items={items} />
          {signal ? <p className="border-t border-border/60 pt-1.5 text-[11px] text-subtle">{SIGNAL_CLASS_LIMITS[signal]}</p> : null}
          {latest?.sourceUrl ? (
            <a href={latest.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] text-core hover:underline">
              <ExternalLink className="size-3" aria-hidden /> Source
            </a>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

function Extras({ id, items }: { id: LiveConnectorId; items: ExternalEvidenceItem[] }) {
  if (id === "youtube") {
    const top = (items.find((i) => i.metric === "recent_video_count")?.details.topVideos as Array<{ title: string; channel: string; url: string; views: number | null; publishedAt: string }> | undefined) ?? [];
    if (!top.length) return null;
    return (
      <details className="text-[11px]">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Most-viewed videos in the sample ({top.length})</summary>
        <ul className="mt-1 space-y-1">
          {top.slice(0, 5).map((v) => (
            <li key={v.url} className="min-w-0">
              <a href={v.url} target="_blank" rel="noopener noreferrer" className="line-clamp-1 text-foreground hover:underline">
                {v.title}
              </a>
              <span className="text-subtle">
                {v.channel} · {v.publishedAt?.slice(0, 10)} · {v.views === null ? "views hidden" : `${v.views.toLocaleString("en-GB")} views (not sales)`}
              </span>
            </li>
          ))}
        </ul>
      </details>
    );
  }
  if (id === "gdelt") {
    const arts = (items.find((i) => i.metric === "article_count")?.details.articles as Array<{ title: string; url: string; domain: string; seenAt: string | null; riskTerms?: string[] }> | undefined) ?? [];
    if (!arts.length) return null;
    return (
      <details className="text-[11px]">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Articles (deduplicated, {arts.length})</summary>
        <ul className="mt-1 space-y-1">
          {arts.slice(0, 6).map((a) => (
            <li key={a.url} className="min-w-0">
              <a href={a.url} target="_blank" rel="noopener noreferrer" className="line-clamp-1 text-foreground hover:underline">
                {a.title}
              </a>
              <span className="text-subtle">
                {a.domain} · {a.seenAt ? a.seenAt.slice(0, 16).replace("T", " ") : "time not reported"}
                {a.riskTerms?.length ? ` · mentions ${a.riskTerms.join(", ")}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </details>
    );
  }
  if (id === "companies_house") {
    const d = items.find((i) => i.metric === "company_status")?.details as Record<string, unknown> | undefined;
    if (!d) return null;
    const facts = [d.type, d.registeredLocality, Array.isArray(d.sicCodes) && d.sicCodes.length ? `SIC ${(d.sicCodes as string[]).join(", ")}` : null, d.lastAccountsMadeUpTo ? `last accounts to ${d.lastAccountsMadeUpTo}` : null].filter(Boolean);
    return (
      <p className="text-[11px] text-muted-foreground">
        “{String(d.companyName)}” · {String(d.companyNumber)}
        {facts.length ? ` · ${facts.join(" · ")}` : ""}
      </p>
    );
  }
  return null;
}
