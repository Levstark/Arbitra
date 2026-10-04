"use client";

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/client-api";

export function ExplainPanel({ productId }: { productId: string }) {
  const [state, setState] = useState<{ text: string; generatedBy: "ai" | "rules"; model?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      setState(await api(`/api/products/${productId}/explain`, { method: "POST" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't generate an explanation");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="gap-3 border-primary/25 bg-primary/[0.04]">
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="size-4 text-primary" /> Explain this product
          </div>
          <Button size="sm" variant={state ? "ghost" : "default"} onClick={run} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} {state ? "Regenerate" : "Explain This Product"}
          </Button>
        </div>
        {error ? <p className="text-sm text-bad">{error}</p> : null}
        {state ? (
          <div className="space-y-2">
            {state.text.split(/\n\n+/).map((p, i) => (
              <p key={i} className="text-sm leading-relaxed text-foreground/90">
                {p}
              </p>
            ))}
            <Badge variant="outline">{state.generatedBy === "ai" ? `AI explanation · ${state.model}` : "Automatic summary (AI not configured)"}</Badge>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">A plain-English summary of the numbers below. It never promises profit — it explains what the data shows and what to check.</p>
        )}
      </CardContent>
    </Card>
  );
}
