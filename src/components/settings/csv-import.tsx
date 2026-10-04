"use client";

import { useState } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client-api";

const SAMPLE = `item_id,sold_date,quantity,title,price
256123456789,2026-10-01,1,Example listing title,21.99
256123456789,2026-09-28,2,Example listing title,21.99`;

export function CsvImport() {
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ imported: number; items: number; skipped: number; errors: string[] } | null>(null);
  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 2_000_000) return toast.error("File is larger than 2 MB — split it into smaller files.");
    setCsv(await f.text());
  }
  async function submit() {
    setBusy(true);
    try {
      const r = await api<{ imported: number; items: number; skipped: number; errors: string[] }>("/api/sales/import", { body: { csv } });
      setResult(r);
      toast.success(`Imported ${r.imported} sales for ${r.items} items`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Import sold data (CSV)</CardTitle>
        <CardDescription>
          Have sold data you obtained legitimately — your own sales reports or a licensed research tool&apos;s export? Import it and matching listings will use it, labelled
          &ldquo;CSV import&rdquo;. Columns: <code className="text-xs">item_id, sold_date, quantity</code> (optional: title, price). UK dates (dd/mm/yyyy) are fine.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm hover:bg-accent">
            <FileUp className="size-4" /> Choose CSV file
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} />
          </label>
          <Button variant="ghost" size="sm" onClick={() => setCsv(SAMPLE)}>
            Show example format
          </Button>
        </div>
        <Textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={6} placeholder={SAMPLE} className="font-mono text-xs" />
        <Button onClick={submit} disabled={busy || csv.trim().length < 10}>
          {busy ? <Loader2 className="animate-spin" /> : <FileUp />} Import
        </Button>
        {result ? (
          <div className="rounded-md border bg-muted/30 p-3 text-xs">
            <p>
              Imported <strong>{result.imported}</strong> sale rows for <strong>{result.items}</strong> items. Skipped {result.skipped}.
            </p>
            {result.errors.map((e) => (
              <p key={e} className="text-warn">
                {e}
              </p>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
