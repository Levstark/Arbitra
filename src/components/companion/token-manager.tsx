"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  active: boolean;
}

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new Error(json.error?.message ?? `Request failed (${res.status})`);
  return json;
}

/** Create, copy (once) and revoke Browser Companion capture tokens. */
export function TokenManager({ tokens }: { tokens: TokenRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("Chrome on this computer");
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy("create");
    setError(null);
    try {
      const out = await call<{ token: string }>("/api/companion/tokens", { method: "POST", body: JSON.stringify({ name }) });
      setCreated(out.token);
      setCopied(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create a token.");
    } finally {
      setBusy(null);
    }
  }

  async function revoke(id: string) {
    setBusy(id);
    setError(null);
    try {
      await call(`/api/companion/tokens/${id}`, { method: "DELETE" });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't revoke the token.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3" data-testid="token-manager">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-56 flex-1 space-y-1 text-xs">
          <span className="font-medium">Name (where you&apos;ll use it)</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-testid="token-name" />
        </label>
        <Button onClick={create} disabled={busy !== null} data-testid="token-create">
          {busy === "create" ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
          Create capture token
        </Button>
      </div>
      {created ? (
        <div className="space-y-2 rounded-lg border border-good/40 bg-good/5 p-3 text-xs" data-testid="token-created">
          <p className="font-semibold">Copy this token into the Arbitra Companion extension now — it won&apos;t be shown again.</p>
          <div className="flex gap-2">
            <code className="flex-1 overflow-x-auto rounded border bg-background px-2 py-1.5 font-mono text-[11px]" data-testid="token-value">
              {created}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(created);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="text-muted-foreground">It can only send captures to your account. Revoke it here if you lose it.</p>
        </div>
      ) : null}
      {error ? (
        <p className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad" role="alert">
          {error}
        </p>
      ) : null}
      {tokens.length ? (
        <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none">
          <table className="w-full text-xs" data-testid="token-list">
            <thead className="bg-surface-2/70">
              <tr>
                {["Name", "Token", "Created", "Last used", "Expires", "Status", ""].map((h, i) => (
                  <th key={`${h}-${i}`} className="px-2 py-1.5 text-left font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id} className="border-t">
                  <td className="px-2 py-1.5">{t.name}</td>
                  <td className="px-2 py-1.5 font-mono">{t.prefix}…</td>
                  <td className="px-2 py-1.5">{t.createdAt.slice(0, 10)}</td>
                  <td className="px-2 py-1.5">{t.lastUsedAt ? t.lastUsedAt.slice(0, 16).replace("T", " ") : "never"}</td>
                  <td className="px-2 py-1.5">{t.expiresAt ? t.expiresAt.slice(0, 10) : "—"}</td>
                  <td className="px-2 py-1.5">{t.active ? <Badge variant="good">active</Badge> : <Badge variant="muted">{t.revokedAt ? "revoked" : "expired"}</Badge>}</td>
                  <td className="px-2 py-1.5">
                    {t.active ? (
                      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => revoke(t.id)} aria-label={`Revoke ${t.name}`}>
                        {busy === t.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                        Revoke
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No tokens yet.</p>
      )}
    </div>
  );
}
