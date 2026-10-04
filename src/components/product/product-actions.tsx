"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Bookmark, BookmarkCheck, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/client-api";
import { ALERT_OPTIONS, alertLabel } from "@/lib/alert-labels";

export function WatchButton({ productId, watched }: { productId: string; watched: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      if (watched) {
        await api(`/api/watchlist/${productId}`, { method: "DELETE" });
        toast.success("Removed from watchlist");
      } else {
        await api("/api/watchlist", { body: { productId } });
        toast.success("Saved to your watchlist");
      }
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant={watched ? "secondary" : "outline"} size="sm" onClick={toggle} disabled={busy}>
      {busy ? <Loader2 className="animate-spin" /> : watched ? <BookmarkCheck /> : <Bookmark />}
      {watched ? "Watching" : "Save product"}
    </Button>
  );
}

export function RefreshButton({ productId }: { productId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true);
    try {
      const res = await api<{ analysisId: string; warnings: string[] }>(`/api/products/${productId}/refresh`, { method: "POST" });
      toast.success("Data refreshed and re-scored");
      res.warnings?.slice(0, 2).forEach((w) => toast.message(w));
      router.push(`/products/${productId}`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refresh failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant="outline" size="sm" onClick={refresh} disabled={busy}>
      <RefreshCw className={busy ? "animate-spin" : ""} /> {busy ? "Refreshing…" : "Refresh data"}
    </Button>
  );
}

export function AlertsDialog({ productId, alerts }: { productId: string; alerts: Array<{ id: string; type: string; threshold: number | null; active: boolean }> }) {
  const router = useRouter();
  const [type, setType] = useState<string>("supplier_price_below");
  const [threshold, setThreshold] = useState("");
  const [busy, setBusy] = useState(false);
  const opt = ALERT_OPTIONS.find((o) => o.type === type)!;

  async function create() {
    setBusy(true);
    try {
      const res = await api<{ triggeredNow: string | null }>("/api/alerts", { body: { productId, type, threshold: opt.needsThreshold ? Number(threshold) : null } });
      toast.success(res.triggeredNow ? `Alert created — and it's already true: ${res.triggeredNow}` : "Alert created. You'll be notified when it triggers.");
      setThreshold("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't create alert");
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    await api(`/api/alerts/${id}`, { method: "DELETE" });
    router.refresh();
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Bell /> Alerts {alerts.length ? <Badge variant="secondary">{alerts.length}</Badge> : null}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Alerts for this product</DialogTitle>
          <DialogDescription>Checked every time the product is refreshed or re-scanned.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Alert me when</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ALERT_OPTIONS.map((o) => (
                  <SelectItem key={o.type} value={o.type}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {opt.needsThreshold ? (
            <div className="space-y-1.5">
              <Label htmlFor="alert-threshold">Threshold {opt.unit ? `(${opt.unit})` : ""}</Label>
              <Input id="alert-threshold" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder={type === "opportunity_above" ? "75" : "9.99"} />
            </div>
          ) : null}
          <Button onClick={create} disabled={busy || (opt.needsThreshold && !threshold)} className="w-full">
            {busy ? <Loader2 className="animate-spin" /> : <Bell />} Create alert
          </Button>
        </div>
        {alerts.length ? (
          <div className="space-y-2 border-t pt-3">
            {alerts.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 text-sm">
                <span className={a.active ? "" : "text-muted-foreground line-through"}>{alertLabel(a.type, a.threshold)}</span>
                <Button variant="ghost" size="icon-sm" onClick={() => remove(a.id)} aria-label="Delete alert">
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Idempotent "save to watchlist" for cards where we don't track watch state. */
export function QuickSaveButton({ productId, className }: { productId: string; className?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "saved">("idle");
  async function save() {
    setState("busy");
    try {
      await api("/api/watchlist", { body: { productId } });
      setState("saved");
      toast.success("Saved to your watchlist");
    } catch (err) {
      setState("idle");
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    }
  }
  return (
    <Button variant="ghost" size="sm" className={className} onClick={save} disabled={state !== "idle"}>
      {state === "busy" ? <Loader2 className="animate-spin" /> : state === "saved" ? <BookmarkCheck /> : <Bookmark />} {state === "saved" ? "Saved" : "Save"}
    </Button>
  );
}
