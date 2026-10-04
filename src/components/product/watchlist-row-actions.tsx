"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client-api";

export function WatchlistRowActions({ productId }: { productId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"refresh" | "remove" | null>(null);
  async function refresh() {
    setBusy("refresh");
    try {
      await api(`/api/products/${productId}/refresh`, { method: "POST" });
      toast.success("Refreshed");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refresh failed");
    } finally {
      setBusy(null);
    }
  }
  async function remove() {
    setBusy("remove");
    try {
      await api(`/api/watchlist/${productId}`, { method: "DELETE" });
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't remove");
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="flex gap-1">
      <Button variant="outline" size="sm" onClick={refresh} disabled={!!busy}>
        {busy === "refresh" ? <Loader2 className="animate-spin" /> : <RefreshCw />} Refresh
      </Button>
      <Button variant="ghost" size="icon-sm" onClick={remove} disabled={!!busy} aria-label="Remove from watchlist">
        {busy === "remove" ? <Loader2 className="animate-spin" /> : <Trash2 />}
      </Button>
    </div>
  );
}
