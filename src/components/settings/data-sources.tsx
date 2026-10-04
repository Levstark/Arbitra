"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleDashed, KeyRound, Loader2, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api } from "@/lib/client-api";

interface Integration {
  id: string;
  label: string;
  configured: boolean;
  configuredVia: "env" | "user" | null;
  note?: string;
  health?: { status: string; text: string };
}
interface Connection {
  provider: string;
  status: string;
  lastError: string | null;
  hint: string | null;
}

export function DataSources({
  activeMode,
  modeReason,
  dataMode,
  integrations,
  connections,
}: {
  activeMode: "demo" | "live" | "unavailable";
  modeReason: string;
  dataMode: "auto" | "demo";
  integrations: Integration[];
  connections: Connection[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function toggleDemo(v: boolean) {
    setBusy(true);
    try {
      await api("/api/settings/data-mode", { method: "PUT", body: { dataMode: v ? "demo" : "auto" } });
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't change mode");
    } finally {
      setBusy(false);
    }
  }
  const conn = (p: string) => connections.find((c) => c.provider === p);

  return (
    <Card id="data-sources">
      <CardHeader>
        <CardTitle>Data sources</CardTitle>
        <CardDescription>
          Official APIs first, licensed providers second, your own imports and observations third. We never scrape marketplaces. Credentials you save here are encrypted
          (AES-256-GCM) and never sent to the browser.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-center">
          <div className="flex-1">
            <div className="flex items-center gap-2 text-sm font-medium">
              Current mode:{" "}
              {activeMode === "live" ? <Badge variant="good">Live data</Badge> : activeMode === "demo" ? <Badge variant="excellent">Demo data</Badge> : <Badge variant="bad">Not configured</Badge>}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{modeReason}</p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="demo-switch" className="text-foreground">
              Force demo data
            </Label>
            <Switch id="demo-switch" checked={dataMode === "demo"} onCheckedChange={toggleDemo} disabled={busy} />
          </div>
        </div>

        <div className="divide-y rounded-lg border">
          {integrations.map((i) => {
            const c = i.id === "ebay-browse" ? conn("ebay") : i.id === "amazon-creators" ? conn("amazon_creators") : i.id === "keepa" ? conn("keepa") : undefined;
            const failed = c?.status === "failed";
            return (
              <div key={i.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <div className="flex flex-1 items-start gap-3">
                  {failed ? <XCircle className="mt-0.5 size-4 text-bad" /> : i.configured ? <CheckCircle2 className="mt-0.5 size-4 text-good" /> : <CircleDashed className="mt-0.5 size-4 text-muted-foreground" />}
                  <div>
                    <div className="text-sm font-medium">
                      {i.label}{" "}
                      {i.configuredVia === "env" ? <Badge variant="outline">via environment</Badge> : i.configuredVia === "user" ? <Badge variant="outline">saved key {c?.hint}</Badge> : null}
                    </div>
                    <p className="text-xs text-muted-foreground">{i.note}</p>
                    {i.health ? (
                      <p className={`mt-1 text-xs ${i.health.status === "ok" ? "text-good" : ["unknown", "unconfigured"].includes(i.health.status) ? "text-muted-foreground" : "text-warn"}`}>
                        Status: {i.health.text}
                      </p>
                    ) : null}
                    {failed && c?.lastError ? <p className="mt-1 text-xs text-bad">Verification failed: {c.lastError}</p> : null}
                  </div>
                </div>
                {i.id === "ebay-browse" ? <ConnectEbay existing={!!c} /> : null}
                {i.id === "amazon-creators" ? <ConnectCreators existing={!!c} /> : null}
                {i.id === "keepa" ? <ConnectKeepa existing={!!c} /> : null}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function useConnection(provider: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  async function save(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await api<{ status: string; lastError: string | null }>("/api/settings/connections", { body: { provider, ...body } });
      if (res.status === "failed") toast.error(`Saved, but verification failed: ${res.lastError}`);
      else toast.success(res.status === "ok" ? "Connected and verified" : "Saved (encrypted)");
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    await api(`/api/settings/connections/${provider}`, { method: "DELETE" });
    toast.success("Removed");
    router.refresh();
  }
  return { busy, open, setOpen, save, remove };
}

function Shell({ title, description, existing, c, children }: { title: string; description: React.ReactNode; existing: boolean; c: ReturnType<typeof useConnection>; children: React.ReactNode }) {
  return (
    <div className="flex gap-1">
      <Dialog open={c.open} onOpenChange={c.setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm">
            <KeyRound /> {existing ? "Update" : "Connect"}
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
        </DialogContent>
      </Dialog>
      {existing ? (
        <Button variant="ghost" size="icon-sm" onClick={c.remove} aria-label="Remove saved credentials">
          <Trash2 />
        </Button>
      ) : null}
    </div>
  );
}

function ConnectEbay({ existing }: { existing: boolean }) {
  const c = useConnection("ebay");
  const [env, setEnv] = useState("production");
  return (
    <Shell
      title="Connect the eBay Browse API"
      existing={existing}
      c={c}
      description={
        <>
          Free: create an account at developer.ebay.com → Application Keys → create a <strong>Production</strong> keyset, then paste the App ID (Client ID) and Cert ID (Client
          Secret). We verify them by requesting an application token.
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          c.save({ clientId: f.get("clientId"), clientSecret: f.get("clientSecret"), environment: env });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="clientId">App ID (Client ID)</Label>
          <Input id="clientId" name="clientId" required autoComplete="off" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="clientSecret">Cert ID (Client Secret)</Label>
          <Input id="clientSecret" name="clientSecret" type="password" required autoComplete="off" />
        </div>
        <div className="space-y-1.5">
          <Label>Environment</Label>
          <Select value={env} onValueChange={setEnv}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="production">Production (real listings)</SelectItem>
              <SelectItem value="sandbox">Sandbox (test data)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" disabled={c.busy} className="w-full">
          {c.busy ? <Loader2 className="animate-spin" /> : null} Save &amp; verify
        </Button>
      </form>
    </Shell>
  );
}

function ConnectCreators({ existing }: { existing: boolean }) {
  const c = useConnection("amazon_creators");
  return (
    <Shell
      title="Connect the Amazon Creators API"
      existing={existing}
      c={c}
      description="Amazon's replacement for PA-API 5. Generate credentials in Associates Central (requires qualifying sales). The credential version is shown next to them — 3.2 for UK/EU."
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          c.save({ credentialId: f.get("credentialId"), credentialSecret: f.get("credentialSecret"), version: f.get("version"), partnerTag: f.get("partnerTag") });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="credentialId">Credential ID</Label>
          <Input id="credentialId" name="credentialId" required autoComplete="off" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="credentialSecret">Credential secret</Label>
          <Input id="credentialSecret" name="credentialSecret" type="password" required autoComplete="off" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="version">Version</Label>
            <Input id="version" name="version" defaultValue="3.2" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="partnerTag">Associate tag</Label>
            <Input id="partnerTag" name="partnerTag" placeholder="yourtag-21" required />
          </div>
        </div>
        <Button type="submit" disabled={c.busy} className="w-full">
          {c.busy ? <Loader2 className="animate-spin" /> : null} Save (encrypted)
        </Button>
      </form>
    </Shell>
  );
}

function ConnectKeepa({ existing }: { existing: boolean }) {
  const c = useConnection("keepa");
  return (
    <Shell title="Connect Keepa" existing={existing} c={c} description="Paste your Keepa API access key (keepa.com → API). Keepa is a paid, licensed Amazon data provider.">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          c.save({ apiKey: new FormData(e.currentTarget).get("apiKey") });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="apiKey">API key</Label>
          <Input id="apiKey" name="apiKey" type="password" required autoComplete="off" />
        </div>
        <Button type="submit" disabled={c.busy} className="w-full">
          {c.busy ? <Loader2 className="animate-spin" /> : null} Save (encrypted)
        </Button>
      </form>
    </Shell>
  );
}
