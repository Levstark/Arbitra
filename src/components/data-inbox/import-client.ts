"use client";

import { readXlsx } from "@/lib/ingestion/xlsx";
import { processJson, processTable, processText, type ProcessOptions, type ProcessResult } from "@/lib/ingestion/pipeline";
import { hashBytes, parseDelimited } from "@/lib/ingestion/text";
import type { ImportOutcome } from "@/lib/ingestion/outcome";
import type { ImportKind, ProcessedImport } from "@/lib/ingestion/types";

/**
 * Browser side of the Data Inbox: files are read and parsed ON THE USER'S DEVICE, buyer personal
 * data is stripped before anything leaves the browser, and normalised records are uploaded in
 * small chunks. The original file is never uploaded.
 */

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const CHUNK_BYTES = 700_000;
const CHUNK_RECORDS = 2_000;

async function apiPost<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new Error(json.error?.message ?? `Request failed (${res.status})`);
  return json;
}

export interface ParseInput {
  file?: File | null;
  text?: string | null;
  kind?: ImportKind | null;
  defaultCurrency: string;
  marketplace: string;
  productId?: string | null;
}

/** Read + parse + privacy-strip + validate, entirely in the browser. */
export async function parseImport(input: ParseInput): Promise<ProcessResult> {
  const base = { kind: input.kind ?? null, now: new Date(), defaultCurrency: input.defaultCurrency, marketplace: input.marketplace, productId: input.productId ?? null };
  if (input.file) {
    const f = input.file;
    if (f.size > MAX_FILE_BYTES) return { ok: false, error: "That file is larger than 25 MB — export a shorter date range.", detection: null };
    const bytes = new Uint8Array(await f.arrayBuffer());
    const opts: ProcessOptions = { ...base, fileName: f.name, fileHash: hashBytes(bytes), sourceType: "csv" };
    const name = f.name.toLowerCase();
    if (name.endsWith(".xlsx") || name.endsWith(".xlsm")) {
      try {
        const { rows } = await readXlsx(bytes);
        return processTable(rows, { ...opts, sourceType: "xlsx" });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Couldn't read that Excel file.", detection: null };
      }
    }
    if (name.endsWith(".xls")) return { ok: false, error: "Old .xls files aren't supported — save it as .xlsx or CSV.", detection: null };
    const text = new TextDecoder("utf-8").decode(bytes);
    if (name.endsWith(".json")) {
      try {
        return processJson(JSON.parse(text), { ...opts, sourceType: "json" });
      } catch {
        return { ok: false, error: "That isn't valid JSON.", detection: null };
      }
    }
    return processTable(parseDelimited(text), opts);
  }
  const text = input.text?.trim() ?? "";
  if (!text) return { ok: false, error: "Choose a file or paste some data first.", detection: null };
  return processText(text, { ...base, fileName: null, sourceType: "paste" });
}

/** Upload a parsed import in chunks, then ask the server to refresh intelligence. */
export async function commitImport(p: ProcessedImport, opts: { productId?: string | null; createProducts?: boolean }, onProgress?: (done: number, total: number) => void): Promise<ImportOutcome> {
  const { importId } = await apiPost<{ importId: string }>("/api/imports", {
    kind: p.kind,
    sourceType: p.sourceType,
    fileName: p.fileName,
    fileHash: p.fileHash,
    summary: {
      rowsTotal: p.summary.rowsTotal,
      rowsSkipped: p.summary.rowsSkipped,
      duplicates: p.summary.duplicates,
      warnings: p.summary.warnings.slice(0, 50),
      issues: p.summary.issues.slice(0, 200).map((i) => ({ ...i, message: i.message.slice(0, 300) })),
      piiColumnsRemoved: p.summary.piiColumnsRemoved,
      ignoredColumns: p.summary.ignoredColumns.slice(0, 200),
      periodStart: p.summary.periodStart,
      periodEnd: p.summary.periodEnd,
      currency: p.summary.currency,
      stale: p.summary.stale,
      confidence: p.summary.confidence,
    },
  });
  const chunks: unknown[][] = [];
  let cur: unknown[] = [];
  let size = 0;
  for (const r of p.records) {
    const n = JSON.stringify(r).length;
    if (cur.length && (size + n > CHUNK_BYTES || cur.length >= CHUNK_RECORDS)) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(r);
    size += n;
  }
  if (cur.length) chunks.push(cur);
  let done = 0;
  for (const c of chunks) {
    await apiPost(`/api/imports/${importId}/records`, { records: c, productId: opts.productId ?? null, createProducts: opts.createProducts ?? false });
    done += c.length;
    onProgress?.(done, p.records.length);
  }
  return apiPost<ImportOutcome>(`/api/imports/${importId}/finish`, {});
}

export async function submitCapture(body: unknown): Promise<ImportOutcome & { recordIssues: Array<{ code: string; message: string }> }> {
  return apiPost("/api/ingest/capture", body);
}

export async function deleteImportRequest(importId: string): Promise<void> {
  const res = await fetch(`/api/imports/${importId}`, { method: "DELETE" });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(json.error?.message ?? "Couldn't delete the import.");
  }
}
