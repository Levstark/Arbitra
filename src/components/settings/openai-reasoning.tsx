"use client";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import type { OpenAIStatus } from "@/lib/services/analyst/openai";
import { Panel } from "@/components/system/panel";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export function OpenAIReasoning({ initial }: { initial: OpenAIStatus }) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  async function action(body: { action: "check" } | { action: "enable"; enabled: boolean }) {
    setBusy(true);
    try { const r = await api<{ openai: OpenAIStatus }>("/api/settings/openai", { body }); setState(r.openai); }
    catch { toast.error("Could not update optional reasoning. The local Analyst remains available."); }
    finally { setBusy(false); }
  }
  return <Panel id="reasoning" label="Optional reasoning" title="OpenAI" meta={<Badge variant={state.status === "CONNECTED" ? "good" : state.status === "ERROR" ? "warn" : "secondary"}>{state.status.replaceAll("_", " ")}</Badge>}>
    <p className="text-sm text-muted-foreground">{state.purpose}</p>
    <p className="mt-2 text-xs text-muted-foreground">When enabled, your question and selected evidence findings are sent to OpenAI. API usage may incur charges. Missing or failed access returns the local Analyst answer. No marketplace facts are generated.</p>
    <p className="mt-2 font-mono text-xs">Model: {state.model} · Last successful check/request: {state.lastSuccessAt ? new Date(state.lastSuccessAt).toLocaleString("en-GB") : "Not checked"}</p>
    <div className="mt-4 flex flex-wrap gap-2"><Button variant="outline" disabled={busy || state.status === "NOT_CONFIGURED"} onClick={() => action({ action: "check" })}>{busy ? "Checking…" : "Check Connection"}</Button><Button variant={state.enabled ? "outline" : "default"} disabled={busy || state.status === "NOT_CONFIGURED"} onClick={() => action({ action: "enable", enabled: !state.enabled })}>{state.enabled ? "Disable OpenAI summaries" : "Enable OpenAI summaries"}</Button></div>
    <p className="mt-3 text-xs text-muted-foreground">Connection checks confirm access to the configured model. Inference quota is checked when a summary runs. Credentials stay on the server.</p>
  </Panel>;
}
