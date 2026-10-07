"use client";

import { useState } from "react";
import { Loader2, PlugZap, Radar } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { api } from "@/lib/client-api";
import { ConnectorStatusChip, ExternalFreshnessLabel, ago } from "@/components/external/status-chip";
import { CONNECTOR_STATUS_LABELS, type ConnectorStatus, type ConnectorStatusView } from "@/lib/external/types";

/**
 * JARVIS Settings → External Intelligence. Status ONLY (CONNECTED / NOT CONFIGURED / ERROR /
 * RATE LIMITED / OPTIONAL), purpose, who uses it, your last successful request and its freshness.
 * Keys live only in the server environment: this panel has no key fields and the API never
 * returns a key, a partial key or "is set to" information — just the NAMES of the settings.
 */
export function ExternalIntelligenceSettings({ initial, nowIso }: { initial: ConnectorStatusView[]; nowIso: string }) {
  const [connectors, setConnectors] = useState(initial);
  const [now, setNow] = useState(() => new Date(nowIso));
  const [busy, setBusy] = useState<string | null>(null);

  async function check(id: string) {
    setBusy(id);
    try {
      const { connector } = await api<{ connector: ConnectorStatusView }>("/api/external/check", { body: { provider: id } });
      setConnectors((all) => all.map((c) => (c.id === id ? connector : c)));
      setNow(new Date());
      const msg = `${connector.label}: ${CONNECTOR_STATUS_LABELS[connector.status]}`;
      if (connector.status === "CONNECTED") toast.success(msg);
      else if (connector.status === "ERROR") toast.error(msg);
      else toast(msg);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't check the connection");
    } finally {
      setBusy(null);
    }
  }

  const counts = connectors.reduce<Partial<Record<ConnectorStatus, number>>>((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {});
  const live = connectors.filter((c) => c.live);
  const planned = connectors.filter((c) => !c.live);

  return (
    <Panel
      label="External intelligence"
      title="Outside sources — status only, never a key"
      icon={Radar}
      id="external"
      className="scroll-mt-24"
      tone="info"
      data-testid="external-intelligence-settings"
      meta={
        <span className="font-mono text-[10.5px] tracking-[0.04em]" data-testid="external-summary">
          {(["CONNECTED", "RATE_LIMITED", "ERROR", "NOT_CONFIGURED", "OPTIONAL"] as const)
            .filter((s) => counts[s])
            .map((s) => `${counts[s]} ${CONNECTOR_STATUS_LABELS[s]}`)
            .join(" · ")}
        </span>
      }
    >
      <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
        <p>
          Outside sources add <strong className="text-foreground">context</strong> to Arbitra&apos;s evidence — social interest, news attention, the UK company register, reference exchange rates and community product
          data. They are never sales, demand or a guarantee, every value keeps its provider, time and limits, and Arbitra works fully without any of them.
        </p>
        <p>
          Keys are set only in the server environment (<code className="font-mono">.env.local</code> or your host&apos;s settings — never a <code className="font-mono">NEXT_PUBLIC_</code> variable). This page shows a
          status, never a key. Requests run only when you ask (Refresh on a product, a company search, a currency conversion) — agents read stored observations and never call providers.
        </p>
      </div>

      <h3 className="label-caps mt-4 mb-2">Live connectors</h3>
      <ul className="divide-y divide-border/60 rounded-md border border-border/70">
        {live.map((c) => (
          <ConnectorRow key={c.id} c={c} now={now} busy={busy === c.id} onCheck={() => check(c.id)} />
        ))}
      </ul>

      <h3 className="label-caps mt-5 mb-2">Prepared — not active</h3>
      <p className="mb-2 text-[11px] text-muted-foreground">
        Official-access placeholders. They stay optional and inactive until valid, authorised access exists — no scraping replaces them.
      </p>
      <ul className="divide-y divide-border/60 rounded-md border border-border/70">
        {planned.map((c) => (
          <ConnectorRow key={c.id} c={c} now={now} busy={false} />
        ))}
      </ul>
    </Panel>
  );
}

function ConnectorRow({ c, now, busy, onCheck }: { c: ConnectorStatusView; now: Date; busy: boolean; onCheck?: () => void }) {
  const canCheck = Boolean(onCheck) && c.status !== "NOT_CONFIGURED";
  return (
    <li className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-start sm:gap-4" data-testid={`external-connector-${c.id}`}>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{c.label}</span>
          <ConnectorStatusChip status={c.status} data-testid={`external-status-${c.id}`} />
        </div>
        <p className="text-xs text-muted-foreground">{c.purpose}</p>
        <p className="text-[11px] text-muted-foreground">{c.detail}</p>
        <dl className="grid gap-x-4 gap-y-0.5 pt-1 text-[11px] sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-subtle">Used by</dt>
          <dd>{c.consumers.join(", ")}</dd>
          <dt className="text-subtle">Setting{c.settings.length === 1 ? "" : "s"}</dt>
          <dd className="font-mono break-all">{c.settings.length ? c.settings.join(", ") : "none — no key needed"}</dd>
          <dt className="text-subtle">Shown as</dt>
          <dd>{c.provenanceLabel}</dd>
          {c.live ? (
            <>
              <dt className="text-subtle">Your last success</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <span title={c.lastSuccessAt ?? undefined}>{ago(c.lastSuccessAt, now)}</span>
                <ExternalFreshnessLabel freshness={c.freshness} />
              </dd>
            </>
          ) : null}
        </dl>
      </div>
      {onCheck ? (
        <Button variant="outline" size="sm" onClick={onCheck} disabled={!canCheck || busy} aria-label={`Check connection: ${c.label}`} data-testid={`external-check-${c.id}`} className="shrink-0">
          {busy ? <Loader2 className="animate-spin" /> : <PlugZap />} Check connection
        </Button>
      ) : null}
    </li>
  );
}
