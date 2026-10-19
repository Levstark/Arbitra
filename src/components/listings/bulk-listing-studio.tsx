"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Download, Eye, FilePlus2, ListChecks, Loader2, RefreshCw, Save, Sparkles, Tags, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import { ResearchActions } from "@/components/product/research-actions";
import { assessDraft, type DraftEdit, type ListingDraftRecord } from "@/lib/listings/drafts";
import type { FeeSettings } from "@/lib/domain/settings";
import { generateListing } from "@/lib/intelligence/listing-studio";
import { categorySuggestions, EBAY_CONDITIONS, fillItemSpecifics, improveDescription, regenerateTitle, suggestKeywords } from "@/lib/listings/assist";
import { ListingPreview } from "./listing-preview";
import { NOT_CONNECTED, publishReadiness, WRITE_BLOCKER } from "@/lib/marketplace/ebay-write";
import { formatMoney } from "@/lib/domain/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/system/panel";
import { Badge } from "@/components/ui/badge";

const money = (n: number | null | undefined, currency: string) => n == null ? "UNAVAILABLE" : formatMoney(n, currency);
const selectClass = "min-h-11 w-full rounded-md border border-input bg-surface-2 px-3 text-sm";
const costFields = [["supplierPrice", "Source price"], ["salePrice", "Proposed selling price"], ["supplierShipping", "Supplier postage"], ["shippingCost", "Fulfilment cost"], ["postageCharged", "Buyer postage"], ["otherCosts", "Other costs"]] as const;

export function BulkListingStudio({ initial, products, fees, initialProduct, initialProducts = [], initialDraft }: { initialProduct?: string; initialProducts?: string[]; initialDraft?: string; initial: ListingDraftRecord[]; products: Array<{ productId: string; title: string }>; fees: FeeSettings }) {
  const [rows, setRows] = useState(initial);
  const [selected, setSelected] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(initial.some((r) => r.id === initialDraft) ? initialDraft! : initial[0]?.id ?? null);
  const [preview, setPreview] = useState(false);
  const [undo, setUndo] = useState<{ id: string; label: string; edit: DraftEdit } | null>(null);
  const [assistNote, setAssistNote] = useState<string | null>(null);
  const [keywordDraft, setKeywordDraft] = useState("");
  const [edits, setEdits] = useState<Record<string, DraftEdit>>({});
  const [references, setReferences] = useState("");
  const [chosen, setChosen] = useState(products.some((p) => p.productId === initialProduct) ? initialProduct! : "");
  const [busy, setBusy] = useState(false);
  const [markup, setMarkup] = useState("");
  const [category, setCategory] = useState("");
  const [shipping, setShipping] = useState("");
  const [history, setHistory] = useState<Record<string, Array<{ revision: number; edit: DraftEdit; status: string; savedAt: string }>>>({});
  const [status, setStatus] = useState("all");
  // products handed over from another screen (Command Center, product page) keep their identity:
  // they are offered by product id, never re-resolved from a title or URL
  const [handoff, setHandoff] = useState(() => initialProducts.filter((id) => products.some((p) => p.productId === id) && !initial.some((r) => r.source.productId === id)));
  const dirty = Object.keys(edits).length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const row = rows.find((r) => r.id === focus);
  const edit = row ? edits[row.id] ?? row.edit : null;
  const assessment = row && edit ? assessDraft(row.source, edit, fees) : null;
  const generated = row && row.source.provenance !== "unavailable" ? generateListing(row.source.facts, row.source.market) : null;
  const patch = (id: string, value: Partial<DraftEdit>) => setEdits((all) => ({ ...all, [id]: { ...(all[id] ?? rows.find((r) => r.id === id)!.edit), ...value } }));
  const checked = (id: string, on: boolean) => setSelected((ids) => on ? [...new Set([...ids, id])] : ids.filter((i) => i !== id));
  // GENERATE / REGENERATE TITLE / IMPROVE DESCRIPTION / FILL ITEM SPECIFICS — from the product facts only; one-step undo
  function assist(action: "title" | "description" | "specifics" | "keywords") {
    if (!row || !edit) return;
    const before = edit;
    if (action === "title") {
      const t = regenerateTitle(row.source, edit.title);
      if (!t) { toast.error("Capture the product facts first — a title is never invented."); return; }
      patch(row.id, { title: t.title });
      setAssistNote(`Title option ${t.position} of ${t.of} (${t.style}) · score ${t.score ?? "—"} — ${t.rationale}`);
    } else if (action === "description") {
      const d = improveDescription(row.source, edit);
      if (!d.changed) { toast.error("Not enough product facts to write a description — capture or import them first."); return; }
      patch(row.id, { description: d.description });
      setAssistNote(d.toConfirm.length ? `Description rebuilt from the facts. Left out until you enter them: ${d.toConfirm.join(", ")}.` : "Description rebuilt from the facts and your postage, dispatch and returns details.");
    } else if (action === "specifics") {
      const f = fillItemSpecifics(row.source, edit);
      patch(row.id, { itemSpecifics: f.itemSpecifics });
      setAssistNote(`${f.added.length ? `Added ${f.added.join(", ")} from the product facts.` : "No new specifics in the product facts."}${f.stillMissing.length ? ` Not in the facts (left blank): ${f.stillMissing.join(", ")}.` : ""}`);
    } else {
      const k = suggestKeywords(row.source).map((x) => x.term);
      patch(row.id, { keywords: [...new Set([...edit.keywords, ...k])].slice(0, 30) });
      setAssistNote(k.length ? `Keywords from your facts and the competitor-title words they support: ${k.join(", ")}.` : "No supported keywords yet — capture eBay results for this product.");
    }
    setUndo({ id: row.id, label: action, edit: before });
  }

  async function add(refs: string[]) {
    if (!refs.length) return;
    setBusy(true);
    try {
      const result = await api<{ drafts: ListingDraftRecord[] }>("/api/listing-drafts", { body: { references: refs } });
      setRows((r) => [...result.drafts, ...r]); setSelected(result.drafts.map((r) => r.id)); setFocus(result.drafts[0]?.id ?? null); setReferences(""); setChosen("");
      setHandoff((ids) => ids.filter((id) => !refs.includes(id)));
      toast.success(`${result.drafts.length} draft${result.drafts.length === 1 ? "" : "s"} added to the queue`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not add drafts"); }
    finally { setBusy(false); }
  }
  async function save(ids: string[], approve = false) {
    setBusy(true); let saved = 0; const failures: string[] = [];
    for (const id of ids) {
      const r = rows.find((r) => r.id === id)!;
      try {
        const { draft } = await api<{ draft: ListingDraftRecord }>("/api/listing-drafts", { method: "PUT", body: { id, revision: r.revision, edit: edits[id] ?? r.edit, approve } });
        setRows((all) => all.map((x) => x.id === id ? draft : x));
        setEdits((all) => { const next = { ...all }; delete next[id]; return next; }); saved++;
      } catch (e) { failures.push(e instanceof Error ? e.message : "Could not save"); }
    }
    setBusy(false);
    if (saved) toast.success(`${saved} draft${saved === 1 ? "" : "s"} ${approve ? "approved" : "saved"}`);
    if (failures.length) toast.error(`${failures.length} need attention: ${failures[0]}`);
  }
  async function remove() {
    setBusy(true);
    try { await api("/api/listing-drafts", { method: "DELETE", body: { ids: selected } }); setRows((r) => r.filter((x) => !selected.includes(x.id))); setEdits((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !selected.includes(id)))); setSelected([]); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not remove drafts"); } finally { setBusy(false); }
  }
  async function exportRows() {
    setBusy(true);
    try {
      if (selected.some((id) => edits[id])) throw new Error("Save and approve your edited drafts before export.");
      const { csv } = await api<{ csv: string }>("/api/listing-drafts/export", { body: { ids: selected } });
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a"); a.href = url; a.download = "arbitra-approved-listing-drafts.csv"; a.click(); URL.revokeObjectURL(url);
      toast.success("Approved drafts exported");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not export"); } finally { setBusy(false); }
  }
  function bulk(action: "title" | "description" | "specifics" | "markup" | "category" | "shipping") {
    if ((action === "markup" && (!markup.trim() || !Number.isFinite(Number(markup)) || Number(markup) < 0 || Number(markup) > 1000)) || (action === "shipping" && (!shipping.trim() || !Number.isFinite(Number(shipping)) || Number(shipping) < 0))) { toast.error("Enter a valid non-negative amount first."); return; }
    selected.forEach((id) => {
      const r = rows.find((r) => r.id === id)!; const e = edits[id] ?? r.edit;
      if (action === "title") { const t = regenerateTitle(r.source, e.title); if (t) patch(id, { title: t.title }); }
      if (action === "description") { const d = improveDescription(r.source, e); if (d.changed) patch(id, { description: d.description }); }
      if (action === "specifics") patch(id, { itemSpecifics: fillItemSpecifics(r.source, e).itemSpecifics });
      if (action === "markup" && e.supplierPrice !== null) patch(id, { salePrice: Math.round(e.supplierPrice * (1 + Number(markup) / 100) * 100) / 100 });
      if (action === "category") patch(id, { category });
      if (action === "shipping") patch(id, { shippingCost: Number(shipping) });
    });
    toast.message("Changes prepared. Save after reviewing.");
  }

  return <div className="space-y-4" data-testid="bulk-listing-studio">
    {handoff.length ? <div className="surface-panel space-y-2 rounded-lg border-core/40 p-4" data-testid="bulk-handoff" role="region" aria-label="Products to list"><p className="text-sm font-semibold">{handoff.length} product{handoff.length === 1 ? "" : "s"} selected for listing drafts</p><ul className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">{handoff.slice(0, 6).map((id) => <li key={id} className="break-words">{products.find((p) => p.productId === id)?.title}</li>)}{handoff.length > 6 ? <li>and {handoff.length - 6} more</li> : null}</ul><div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => add(handoff)}><FilePlus2 />Create {handoff.length} draft{handoff.length === 1 ? "" : "s"}</Button><Button variant="ghost" disabled={busy} onClick={() => setHandoff([])}>Not now</Button></div><p className="text-xs text-muted-foreground">Drafts are prepared from each product’s saved facts and market evidence. Nothing is published.</p></div> : null}
    <Panel label="Add to your draft queue" icon={FilePlus2} tone="core">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="bulk-urls">Product URLs or ASINs · one per line</Label><Textarea id="bulk-urls" value={references} onChange={(e) => setReferences(e.target.value)} placeholder="Paste up to 50 product references" /><Button disabled={busy || !references.trim()} onClick={() => add(references.split(/\n+/).map((r) => r.trim()).filter(Boolean))}>Add references</Button></div>
        <div className="space-y-2"><Label htmlFor="bulk-product">Captured or imported product</Label><select id="bulk-product" className={selectClass} value={chosen} onChange={(e) => setChosen(e.target.value)}><option value="">Select a product</option>{products.map((p) => <option key={p.productId} value={p.productId}>{p.title}</option>)}</select><Button variant="outline" disabled={busy || !chosen} onClick={() => add([chosen])}>Add selected product</Button><p className="text-xs leading-relaxed text-muted-foreground">A URL alone cannot supply facts. Unresolved references stay in research-required drafts. <Link href="/companion" className="text-core underline">Capture a public page</Link> or <Link href="/data" className="text-core underline">import data</Link>, then add the researched product.</p></div>
      </div>
    </Panel>
    <div className="rounded-md border border-border bg-surface-1 p-3 text-xs leading-relaxed text-muted-foreground" data-testid="bulk-write-status">EBAY WRITE: <b className="text-warn">NEEDS AUTHORISED EBAY CONNECTION</b>. {WRITE_BLOCKER} Export creates a portable CSV worksheet with copy-ready listing data — not an eBay upload template. Supplier images are excluded until you confirm reuse rights. Approved drafts also appear in the <Link href="/actions" className="text-core underline">Action Queue</Link> as EXPORT READY.</div>
    {rows.length ? <>
      <Panel label="Bulk actions" meta={<span>{selected.length} selected · {Object.keys(edits).length} unsaved</span>}>
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy || !selected.length} onClick={() => bulk("title")}>Regenerate titles</Button><Button variant="outline" disabled={busy || !selected.length} onClick={() => bulk("description")}>Improve descriptions</Button><Button variant="outline" disabled={busy || !selected.length} onClick={() => bulk("specifics")}>Fill item specifics</Button><Button variant="outline" disabled={busy || !selected.length} onClick={() => save(selected)}><Save />Save selected</Button><Button disabled={busy || !selected.length} onClick={() => save(selected, true)}><Check />Approve selected</Button><Button variant="outline" disabled={busy || !selected.length} onClick={exportRows}><Download />Export CSV</Button><Button variant="ghost" disabled={busy || !selected.length} onClick={remove}><Trash2 />Remove selected</Button></div>
        <details className="mt-3"><summary className="cursor-pointer py-2 text-xs text-core">Pricing, category and shipping assumptions</summary><div className="mt-2 grid gap-3 md:grid-cols-3">{([["Markup %", markup, setMarkup, "markup"], ["Category", category, setCategory, "category"], ["Fulfilment cost", shipping, setShipping, "shipping"]] as const).map(([label, value, setter, action]) => <div key={action} className="space-y-1"><Label htmlFor={`bulk-${action}`}>{label}</Label><Input id={`bulk-${action}`} value={value} onChange={(e) => setter(e.target.value)} type={action === "category" ? "text" : "number"} min={0} /><Button variant="outline" disabled={busy || !selected.length || !value} onClick={() => bulk(action)}>Apply to selected</Button></div>)}</div></details>
      </Panel>
      <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel label="Draft queue" meta={<label className="flex items-center gap-2"><input type="checkbox" checked={selected.length === rows.length} onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} />Select all</label>}>
          <label className="mb-3 block text-xs text-muted-foreground">Status<select aria-label="Filter draft status" className={`${selectClass} mt-1`} value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">All drafts</option><option value="draft">Needs review</option><option value="approved">Approved</option></select></label>
          <div className="space-y-2">{rows.filter((r) => status === "all" || r.status === status).map((r) => {
            const e = edits[r.id] ?? r.edit; const a = assessDraft(r.source, e, fees);
            return <article key={r.id} className={`rounded-md border p-3 ${focus === r.id ? "border-core/60 bg-core/5" : "border-border"}`}><div className="flex items-start gap-2"><input className="mt-1 size-5 shrink-0" type="checkbox" checked={selected.includes(r.id)} onChange={(ev) => checked(r.id, ev.target.checked)} aria-label={`Select ${e.title || r.source.reference}`} /><button className="min-h-11 min-w-0 flex-1 break-words text-left text-sm font-medium hover:text-core" onClick={() => setFocus(r.id)}>{e.title || r.source.reference}<span className="mt-1 block text-[11px] text-muted-foreground">{r.source.supplier} · {r.source.provenance.replaceAll("_", " ").toUpperCase()}</span></button><Badge variant={edits[r.id] ? "warn" : r.status === "approved" ? "good" : "secondary"}>{edits[r.id] ? "Unsaved" : r.status}</Badge></div><p className="mt-2 text-xs font-semibold text-core">{a.readiness}</p>{a.missing.length ? <div className="mt-2 space-y-2 text-sm"><p>Missing: {a.missing.join(", ")}</p><ResearchActions url={r.source.url} productId={r.source.productId} /></div> : <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">{[["Source price", money(e.supplierPrice, r.source.currency)], ["eBay price", money(e.salePrice, r.source.currency)], ["Est. fees", a.feeEstimate ? `${money(a.feeEstimate.total, r.source.currency)}${a.feeAssumesFreePostage ? " (free postage)" : ""}` : "UNAVAILABLE"], ["Est. profit", a.profit ? money(a.profit.profit, r.source.currency) : a.estimate ? `${money(a.estimate.profit, r.source.currency)} ESTIMATE — excl. ${a.estimate.excludes.join(", ")}` : "UNAVAILABLE"], ["Margin", a.profit ? `${Math.round(a.profit.marginPct)}%` : a.estimate ? `${Math.round(a.estimate.marginPct)}% (estimate)` : "UNAVAILABLE"], ["Stock", r.source.stock ?? "NOT SHOWN"], ["Title", `${e.title.length}/80`], ["Completeness", `${a.completeness}% · ${a.blocks.length + a.warnings.length} warnings`]].map(([k,v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="mt-0.5 break-words font-mono">{v}</dd></div>)}</dl>}</article>;
          })}</div>
        </Panel>
        {row && edit && assessment ? <Panel label="Review & edit" title={edit.title || "Research required"} tone="core" data-testid="draft-editor">
          <div className="space-y-4">
            <p className="font-semibold text-core">{assessment.readiness}</p>
            {(() => { const pr = publishReadiness({ status: edits[row.id] ? "draft" : row.status, blocks: assessment.blocks, edit, connection: NOT_CONNECTED }); return <div className="rounded-md border border-border px-3 py-2 text-xs" data-testid="publish-state"><p className="font-mono font-semibold">{pr.label}</p>{pr.state === "NEEDS REVIEW" ? <p className="mt-1 text-muted-foreground">{assessment.blocks.length ? "Fix the blocking checks below, then approve." : edits[row.id] ? "Save, then approve to make it export-ready." : "Approve to make it export-ready."}</p> : <p className="mt-1 text-muted-foreground">Export the CSV or copy the listing text into Seller Hub.{pr.ebayMissing.length ? ` Publishing from Arbitra would also need: ${pr.ebayMissing.join("; ")}.` : ""}</p>}</div>; })()}
            {assessment.missing.length ? <div className="space-y-2"><p>Missing: {assessment.missing.join(", ")}. Capture or update the source, then add its refreshed product to the queue. Existing drafts remain preserved.</p><ResearchActions url={row.source.url} productId={row.source.productId} /></div> : null}
            {!row.source.facts.features.length ? <p className="text-xs text-muted-foreground">Product features not captured; add verified details for a fuller description.</p> : null}
            <p className="text-xs text-muted-foreground">{row.source.priceBasis && row.source.priceBasis !== "none" ? `Price reference: ${row.source.priceBasis.replaceAll("_", " ")} - review before selling.` : "MARKET EVIDENCE REQUIRED - import Product Research, Seller Hub or a captured listing."}</p>
            {row.source.imageUrl ? <a className="inline-flex min-h-11 items-center text-core underline" href={row.source.imageUrl} target="_blank" rel="noopener noreferrer">View source image reference (reuse permission required)</a> : null}
            <p className="break-words text-xs text-muted-foreground">Source: {row.source.provenance.replaceAll("_", " ").toUpperCase()} · {row.source.observedAt ? new Date(row.source.observedAt).toLocaleDateString("en-GB") : "time unavailable"} · draft edits are USER SUPPLIED. {row.source.url ? <a href={row.source.url} target="_blank" rel="noopener noreferrer" className="text-core underline">Inspect source</a> : null}</p>
            <div className="space-y-2 rounded-md border border-core/30 bg-core/5 p-3" data-testid="listing-assistant">
              <p className="label-caps text-core">Listing assistant · from your product facts only (free, no paid AI)</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => assist("title")} data-testid="assist-regenerate-title"><RefreshCw />Regenerate title</Button>
                <Button size="sm" variant="outline" onClick={() => assist("description")} data-testid="assist-improve-description"><Sparkles />Improve description</Button>
                <Button size="sm" variant="outline" onClick={() => assist("specifics")} data-testid="assist-fill-specifics"><ListChecks />Fill item specifics</Button>
                <Button size="sm" variant="outline" onClick={() => assist("keywords")} data-testid="assist-keywords"><Tags />Suggest keywords</Button>
                <Button size="sm" variant={preview ? "default" : "outline"} onClick={() => setPreview((v) => !v)} aria-pressed={preview} data-testid="assist-preview"><Eye />{preview ? "Back to editor" : "Preview"}</Button>
                {undo && undo.id === row.id ? <Button size="sm" variant="ghost" onClick={() => { patch(row.id, undo.edit); setUndo(null); setAssistNote("Undone."); }}><Undo2 />Undo</Button> : null}
              </div>
              {assistNote ? <p className="text-xs text-muted-foreground" role="status" data-testid="assist-note">{assistNote}</p> : null}
            </div>
            {preview ? <ListingPreview edit={edit} currency={row.source.currency} /> : null}
            <div className="grid grid-cols-2 gap-3"><label className="text-xs text-muted-foreground">SKU<Input value={edit.sku} onChange={(e) => patch(row.id, { sku: e.target.value })} /></label><label className="text-xs text-muted-foreground">Quantity confirmed<Input type="number" min={0} value={edit.quantity ?? ""} onChange={(e) => patch(row.id, { quantity: e.target.value === "" ? null : Number(e.target.value) })} /></label><label className="text-xs text-muted-foreground">Handling days<Input type="number" min={0} value={edit.handlingDays ?? ""} onChange={(e) => patch(row.id, { handlingDays: e.target.value === "" ? null : Number(e.target.value) })} /></label><label className="text-xs text-muted-foreground">Your notes<Textarea value={edit.notes} onChange={(e) => patch(row.id, { notes: e.target.value })} /></label></div>
            <div><Label htmlFor="draft-title">Title · {edit.title.length}/80</Label><Input id="draft-title" value={edit.title} onChange={(e) => patch(row.id, { title: e.target.value })} /><p className="mt-1 text-xs text-muted-foreground">{assessment.titleScore.summary}</p></div>
            <div><Label htmlFor="draft-description">Factual description</Label><Textarea id="draft-description" className="min-h-48" value={edit.description} onChange={(e) => patch(row.id, { description: e.target.value })} /></div>
            <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="draft-category">Category</Label><Input id="draft-category" list="draft-category-options" value={edit.category} onChange={(e) => patch(row.id, { category: e.target.value })} /><datalist id="draft-category-options">{categorySuggestions(row.source).map((c) => <option key={c} value={c} />)}</datalist></div><div><Label htmlFor="draft-condition">Condition · verify yourself</Label><Input id="draft-condition" list="draft-condition-options" placeholder="Not confirmed" value={edit.condition} onChange={(e) => patch(row.id, { condition: e.target.value })} /><datalist id="draft-condition-options">{EBAY_CONDITIONS.map((c) => <option key={c} value={c} />)}</datalist></div></div>
            <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="draft-shipping-service">Postage service</Label><Input id="draft-shipping-service" placeholder="e.g. Royal Mail Tracked 48" value={edit.shippingService} onChange={(e) => patch(row.id, { shippingService: e.target.value })} /></div><div><Label htmlFor="draft-returns">Returns policy</Label><Input id="draft-returns" placeholder="e.g. 30 days, buyer pays return postage" value={edit.returnsPolicy} onChange={(e) => patch(row.id, { returnsPolicy: e.target.value })} /></div></div>
            <div data-testid="draft-keywords"><Label htmlFor="draft-keyword-input">Search keywords · {edit.keywords.length}/30 (for your title and item specifics; not published)</Label><div className="mt-1 flex flex-wrap gap-1.5">{edit.keywords.map((k) => <button key={k} type="button" className="inline-flex min-h-9 items-center gap-1 rounded-full border border-border px-2.5 text-xs hover:border-bad hover:text-bad" onClick={() => patch(row.id, { keywords: edit.keywords.filter((x) => x !== k) })} aria-label={`Remove keyword ${k}`}>{k} ×</button>)}</div><form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); const k = keywordDraft.trim().toLowerCase(); if (k && !edit.keywords.includes(k) && edit.keywords.length < 30) patch(row.id, { keywords: [...edit.keywords, k.slice(0, 60)] }); setKeywordDraft(""); }}><Input id="draft-keyword-input" value={keywordDraft} onChange={(e) => setKeywordDraft(e.target.value)} placeholder="Add a keyword" /><Button type="submit" variant="outline">Add</Button></form></div>
            <details><summary className="cursor-pointer py-2 text-sm text-core">Item specifics · factual values only</summary><div className="space-y-2">{Object.entries(edit.itemSpecifics).map(([k,v]) => <label key={k} className="block text-xs">{k}<Input value={v} onChange={(e) => patch(row.id, { itemSpecifics: { ...edit.itemSpecifics, [k]: e.target.value } })} /></label>)}<form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); const k = String(f.get("name") ?? "").trim(); if (k) patch(row.id, { itemSpecifics: { ...edit.itemSpecifics, [k]: String(f.get("value") ?? "") } }); e.currentTarget.reset(); }}><Input name="name" placeholder="Specific name" aria-label="New specific name" /><Input name="value" placeholder="Verified value" aria-label="New specific value" /><Button type="submit" variant="outline">Add</Button></form></div></details>
            <div><p className="label-caps mb-2">Price & costs · {row.source.currency} · editable assumptions</p><div className="grid grid-cols-2 gap-3">{costFields.map(([key,label]) => <label key={key} className="text-xs text-muted-foreground">{label}<Input aria-label={label} type="number" min={0} step="0.01" inputMode="decimal" value={edit[key] ?? ""} onChange={(e) => patch(row.id, { [key]: e.target.value === "" ? null : Number(e.target.value) })} /></label>)}</div><p className="mt-2 text-xs">{assessment.profit ? <>Profit (all costs entered): <b className="text-core">{money(assessment.profit.profit, row.source.currency)}</b> · margin {Math.round(assessment.profit.marginPct)}%</> : assessment.estimate ? <>Estimated profit: <b className="text-core">{money(assessment.estimate.profit, row.source.currency)}</b> <span className="label-caps">ESTIMATE</span> · margin {Math.round(assessment.estimate.marginPct)}% · excludes {assessment.estimate.excludes.join(", ")} — enter them above to confirm.</> : <>Estimated profit: <b className="text-core">UNAVAILABLE</b> — enter the supplier price and sale price.</>}</p><p className="mt-1 text-xs text-muted-foreground">Competitor asking prices: lowest {money(row.source.market?.lowestPrice, row.source.currency)} · median {money(row.source.market?.medianPrice, row.source.currency)}. Asking prices are not sold prices.</p></div>
            {edit.salePrice !== null ? <details><summary className="min-h-11 cursor-pointer py-3 text-sm text-core">Margin at alternative prices · what-if estimates</summary><div className="grid grid-cols-3 gap-2 text-xs">{[0.9, 1, 1.1].map((factor) => { const price = Math.round(edit.salePrice! * factor * 100) / 100; const a = assessDraft(row.source, { ...edit, salePrice: price }, fees); return <div key={factor} className="rounded border p-2"><b>{money(price, row.source.currency)}</b><p className="mt-1">Profit {a.profit ? money(a.profit.profit, row.source.currency) : a.estimate ? `${money(a.estimate.profit, row.source.currency)} (est.)` : "UNAVAILABLE"}</p><p>Margin {a.profit ? `${Math.round(a.profit.marginPct)}%` : a.estimate ? `${Math.round(a.estimate.marginPct)}% (est.)` : "UNAVAILABLE"}</p></div>; })}</div></details> : null}
            <details><summary className="min-h-11 cursor-pointer py-3 text-sm text-core">Revision history · current {row.revision}</summary><Button variant="outline" onClick={async () => { try { const r = await api<{ history: Array<{ revision: number; edit: DraftEdit; status: string; savedAt: string }> }>(`/api/listing-drafts?id=${row.id}`); setHistory((h) => ({ ...h, [row.id]: r.history })); } catch { toast.error("History could not load. Please retry."); } }}>Load saved history</Button><ol className="mt-2 space-y-2">{history[row.id]?.map((h) => <li key={h.revision} className="rounded border p-2 text-xs"><details><summary className="cursor-pointer py-2">Revision {h.revision} · {h.status} · {new Date(h.savedAt).toLocaleString("en-GB")}</summary><p className="mt-2">{h.edit.title}</p><p className="mt-2 whitespace-pre-wrap">{h.edit.description}</p><p className="mt-2">Price {money(h.edit.salePrice, row.source.currency)} · SKU {h.edit.sku}</p><Button className="mt-2" variant="outline" onClick={() => patch(row.id, h.edit)}>Restore into editor</Button></details></li>)}</ol></details>
            <details><summary className="cursor-pointer py-2 text-sm text-core">Images & reuse rights</summary><Label htmlFor="draft-rights">Image permission</Label><select id="draft-rights" className={selectClass} value={edit.imageRights} onChange={(e) => patch(row.id, { imageRights: e.target.value as DraftEdit["imageRights"] })}><option value="unconfirmed">Unconfirmed — exclude images</option><option value="owned_or_licensed">I own or have permission to reuse these images</option><option value="no_images">I will add my own images later</option></select><Label htmlFor="draft-images">Permitted image URLs · one per line</Label><Textarea id="draft-images" value={edit.imageUrls.join("\n")} onChange={(e) => patch(row.id, { imageUrls: e.target.value.split("\n").filter(Boolean) })} /></details>
            {generated ? <details><summary className="cursor-pointer py-2 text-sm text-core">Search phrases, bullets & buyer guidance</summary><p className="text-xs text-muted-foreground">Supported search phrases: {generated.marketTerms.filter((t) => t.supported).map((t) => t.term).join(", ") || "No competitor keyword evidence yet."}</p><ul className="mt-2 list-disc space-y-1 pl-4 text-xs">{generated.bullets.map((b) => <li key={b}>{b}</li>)}</ul><p className="mt-2 text-xs text-muted-foreground">Make size, compatibility, condition, delivery and returns explicit to reduce buyer uncertainty. These are editorial suggestions, not conversion predictions.</p>{row.source.productId ? <Link className="mt-2 block text-xs text-core underline" href={`/studio/listing?product=${row.source.productId}`}>Open full Listing & Psychology analysis</Link> : null}</details> : null}
            <div role="status" className="space-y-1 rounded-md border border-warn/25 bg-warn/5 p-3 text-xs">{[...assessment.blocks, ...assessment.warnings].map((w) => <p key={w}>{w}</p>)}{!assessment.blocks.length ? <p className="text-good">Required fields complete. Review the source before approval.</p> : null}</div>
            <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => save([row.id])}>{busy ? <Loader2 className="animate-spin" /> : <Save />}Save draft</Button><Button variant="outline" disabled={busy || assessment.blocks.length > 0} onClick={() => save([row.id], true)}><Check />Approve draft</Button><Button variant="outline" onClick={() => navigator.clipboard.writeText(`${edit.title}\n\n${edit.description}\n\n${Object.entries(edit.itemSpecifics).map(([k,v]) => `${k}: ${v}`).join("\n")}`).then(() => toast.success("Listing text copied"), () => toast.error("Clipboard unavailable; select the text instead."))}>Copy listing text</Button></div>
          </div>
        </Panel> : null}
      </div>
    </> : <div className="surface-panel rounded-lg px-6 py-12 text-center"><p className="text-lg font-medium">Your draft queue is empty</p><p className="mt-2 text-sm text-muted-foreground">Add a captured product or paste references above. Unknown specifications stay blank.</p></div>}
  </div>;
}
