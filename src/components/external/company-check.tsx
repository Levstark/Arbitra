"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, ExternalLink, Link2, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/client-api";

interface CompanyHit {
  companyNumber: string;
  name: string;
  status: string | null;
  type: string | null;
  incorporatedOn: string | null;
  ceasedOn: string | null;
  addressSnippet: string | null;
  url: string;
}

interface LinkRun {
  status: string;
  message: string;
}

/**
 * UK company register check (Companies House). Shows what the public register says — status,
 * incorporation date, type — and never turns it into a reliability or trust rating. Search results
 * aren't stored; linking one to a product stores its record as External evidence.
 */
export function CompanyCheck({ configured, productId, defaultQuery = "", compact = false }: { configured: boolean; productId?: string | null; defaultQuery?: string; compact?: boolean }) {
  const id = useId();
  const router = useRouter();
  const [q, setQ] = useState(defaultQuery);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState<string | null>(null);
  const [hits, setHits] = useState<CompanyHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!configured) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="company-check-unconfigured">
        Companies House is <strong className="font-mono text-foreground">NOT CONFIGURED</strong> — set <code className="font-mono">COMPANIES_HOUSE_API_KEY</code> in the server environment (free key from the Companies House developer hub) to check UK
        company registrations. Optional: everything else works without it.
      </p>
    );
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const { companies } = await api<{ companies: CompanyHit[] }>(`/api/external/companies?${new URLSearchParams({ q: q.trim() })}`);
      setHits(companies);
    } catch (err) {
      setHits(null);
      setError(err instanceof Error ? err.message : "Companies House is unavailable right now.");
    } finally {
      setBusy(false);
    }
  }

  async function link(h: CompanyHit) {
    if (!productId) return;
    setLinking(h.companyNumber);
    try {
      const { run } = await api<{ run: LinkRun }>("/api/external/companies/link", { body: { companyNumber: h.companyNumber, productId, query: h.name } });
      if (run.status === "saved" || run.status === "unchanged") toast.success(run.message);
      else toast.error(run.message);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't link the company");
    } finally {
      setLinking(null);
    }
  }

  return (
    <div className="space-y-2" data-testid="company-check">
      <form onSubmit={search} className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${id}-q`} className="text-[11px] leading-tight text-muted-foreground">
            UK company name or number
          </Label>
          <Input id={`${id}-q`} data-testid="company-query" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. supplier's registered name or 8-digit number" maxLength={120} autoComplete="off" />
        </div>
        <Button type="submit" variant="outline" size="sm" className="h-9" disabled={busy || q.trim().length < 2} data-testid="company-search">
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Check register
        </Button>
      </form>
      <p className="text-[11px] text-subtle" data-testid="company-trust-note">
        <strong className="font-mono tracking-[0.04em] text-warn">REGISTERED COMPANY ≠ TRUSTED SUPPLIER</strong> · EXTERNAL API · Companies House public register. Registration is a public record — never a guarantee of reliability, quality or
        trustworthiness.
      </p>
      <div aria-live="polite">
        {error ? (
          <p role="alert" className="text-xs text-warn">
            {error}
          </p>
        ) : null}
        {hits ? (
          hits.length ? (
            <ul className={compact ? "space-y-1.5" : "divide-y divide-border/60 rounded-md border border-border/70"} data-testid="company-results">
              {hits.slice(0, compact ? 5 : 8).map((h) => (
                <li key={h.companyNumber} className={compact ? "rounded-md border border-border/60 px-3 py-2" : "px-3 py-2"}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Building2 className="size-3.5 text-muted-foreground" aria-hidden />
                    <span className="text-sm font-medium">{h.name}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{h.companyNumber}</span>
                    <Badge variant={h.status === "active" ? "good" : h.status ? "warn" : "muted"}>{h.status ? `register: ${h.status}` : "status not reported"}</Badge>
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {[h.type, h.incorporatedOn ? `incorporated ${h.incorporatedOn}` : "incorporation date not reported", h.ceasedOn ? `ceased ${h.ceasedOn}` : null, h.addressSnippet].filter(Boolean).join(" · ")}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
                      <a href={h.url} target="_blank" rel="noopener noreferrer">
                        <ExternalLink /> View on the register
                      </a>
                    </Button>
                    {productId ? (
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={linking !== null} onClick={() => link(h)} data-testid={`company-link-${h.companyNumber}`}>
                        {linking === h.companyNumber ? <Loader2 className="animate-spin" /> : <Link2 />} Link as this product&apos;s supplier
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No company on the register matches “{q.trim()}”.</p>
          )
        ) : null}
      </div>
    </div>
  );
}
