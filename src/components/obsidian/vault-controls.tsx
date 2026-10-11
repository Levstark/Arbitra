"use client";
import { useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";
import { Badge } from "@/components/ui/badge";
import { NOTE_KINDS, type NoteKind, type VaultNote, type VaultStatus } from "@/lib/obsidian/types";

export function VaultSync({ id, seller = false }: { id: string; seller?: boolean }) {
  const [kind, setKind] = useState<NoteKind>(seller ? "seller" : "product");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ path: string; uri: string } | null>(null);
  const [note, setNote] = useState<VaultNote | null>(null);
  const [message, setMessage] = useState("");
  async function run(read = false) {
    setBusy(true); setMessage("");
    try {
      if (read && saved) setNote(await api<VaultNote>("/api/obsidian", { body: { action: "read", path: saved.path } }));
      else { const result = await api<{ path: string; uri: string; action: string }>("/api/obsidian", { body: { action: "sync", kind, id } }); setSaved(result); setNote(null); setMessage(`Obsidian note ${result.action}. Personal writing preserved.`); }
    } catch (e) { setMessage(e instanceof ApiError ? e.message : "Obsidian is OFFLINE. Other tools remain available."); }
    finally { setBusy(false); }
  }
  return <section aria-label="Obsidian product knowledge" className="surface-panel min-w-0 space-y-3 rounded-lg p-3">
    <div className="flex flex-wrap items-center gap-2"><label className="text-xs" htmlFor={`vault-kind-${id}`}>Knowledge note</label><select id={`vault-kind-${id}`} value={kind} className="min-h-11 max-w-full rounded border bg-background px-2 text-sm" onChange={e => { setKind(e.target.value as NoteKind); setSaved(null); setNote(null); setMessage(""); }}>
      {Object.entries(NOTE_KINDS).filter(([k]) => seller ? k === "seller" : k !== "seller").map(([k, v]) => <option key={k} value={k}>{v.replace(/^\d+ - /, "")}</option>)}
    </select><Button variant="outline" disabled={busy} onClick={() => run()}>Sync to Obsidian</Button>
    {saved && <><a className="inline-flex min-h-11 items-center text-sm text-core underline" href={saved.uri}>Open in Obsidian</a><Button variant="outline" disabled={busy} onClick={() => run(true)}>Read saved note</Button></>}</div>
    <p className="text-xs text-muted-foreground">Intentional local sync. Edit My Notes and Questions / Follow-up in Obsidian; Arbitra preserves them.</p>
    <p role="status" className="text-sm">{busy ? "Connecting to local vault…" : message}</p>
    {note && <details open><summary className="cursor-pointer text-sm font-medium">USER KNOWLEDGE · saved note</summary><pre tabIndex={0} aria-label="Saved Obsidian note content" className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded border p-3 text-xs">{note.content}</pre></details>}
  </section>;
}
export function VaultSettings({ initial }: { initial: VaultStatus }) {
  const [state, setState] = useState(initial), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<Array<{ path: string; uri: string }>>([]);
  const [note, setNote] = useState<VaultNote | null>(null);
  async function run(action: "check" | "initialise" | "search" | "read", path?: string) {
    setBusy(true); setMessage("");
    try {
      if (action === "check") { const result = await api<VaultStatus>("/api/obsidian", { body: { action } }); setState(result); setMessage(result.status); }
      if (action === "initialise") { const r = await api<{ created: number; preserved: number; status: VaultStatus }>("/api/obsidian", { body: { action } }); setState(r.status); setMessage(`${r.created} folder indexes created; ${r.preserved} existing indexes preserved.`); }
      if (action === "search") { setNote(null); const r = await api<{ notes: Array<{ path: string; uri: string }> }>("/api/obsidian", { body: { action, query } }); setNotes(r.notes); setMessage(`${r.notes.length} matching notes in your account workspace.`); }
      if (action === "read") setNote(await api<VaultNote>("/api/obsidian", { body: { action, path } }));
    } catch (e) { setMessage(e instanceof ApiError ? e.message : "Obsidian is OFFLINE. Other tools remain available."); }
    finally { setBusy(false); }
  }
  return <Panel id="knowledge-vault" label="Local only" title="Obsidian Knowledge Vault" meta={<Badge variant={state.status === "CONNECTED" ? "good" : "secondary"}>{state.status}</Badge>}>
    <p className="text-sm">Vault: {state.vaultName} · Local only</p><p className="mt-2 text-sm text-muted-foreground">{state.message}</p>
    <p className="mt-2 text-xs">Last successful connection: {state.lastSuccessAt ? new Date(state.lastSuccessAt).toLocaleString("en-GB") : "Not yet connected"}</p>
    <div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => run("check")}>Test connection</Button><Button variant="outline" disabled={busy || state.status === "NOT CONFIGURED"} onClick={() => run("initialise")}>Initialise knowledge vault</Button></div>
    <p className="mt-3 text-xs text-muted-foreground">Use Sync to Obsidian on a product or seller to save research intentionally. Notes are scoped to your account. Personal writing is USER KNOWLEDGE; it never becomes verified marketplace evidence. The optional Analyst retrieves it separately from its evidence-based answer. Note excerpts are not saved to conversation history or sent to an AI provider.</p>
    <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void run("search"); }}><label className="min-w-0 flex-1 text-xs" htmlFor="vault-search">Search your knowledge notes<input id="vault-search" value={query} onChange={e => setQuery(e.target.value)} minLength={2} maxLength={200} required className="mt-1 block min-h-11 w-full rounded border bg-background px-3 text-sm" /></label><Button variant="outline" disabled={busy || state.status === "NOT CONFIGURED"}>Search notes</Button></form>
    <p role="status" className="mt-2 text-sm">{busy ? "Connecting to local vault…" : message}</p>
    {notes.length > 0 && <ul className="mt-3 space-y-2">{notes.map(n => <li key={n.path} className="flex min-w-0 flex-wrap items-center gap-2"><button type="button" disabled={busy} className="min-h-11 break-all text-left text-xs text-core underline" onClick={() => run("read", n.path)}>{n.path}</button><a className="inline-flex min-h-11 items-center text-xs underline" href={n.uri}>Open in Obsidian</a></li>)}</ul>}
    {note && <details open className="mt-3"><summary>USER KNOWLEDGE · saved note</summary><pre tabIndex={0} aria-label="Saved Obsidian note content" className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">{note.content}</pre></details>}
  </Panel>;
}
