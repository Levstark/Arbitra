import type { ImportKind } from "./types";

/** What the server reports after an import or capture (shared by the API and the Data Inbox UI). */
export interface ImportOutcome {
  importId: string;
  kind: ImportKind;
  kindLabel: string;
  sourceType: string;
  fileName: string | null;
  status: "open" | "completed";
  rowsTotal: number;
  rowsImported: number;
  rowsSkipped: number;
  duplicates: number;
  warnings: number;
  issues: Array<{ row: number | null; severity: string; code: string; message: string }>;
  piiColumnsRemoved: string[];
  stale: boolean;
  confidence: { level: string; score: number; reasons: string[] } | null;
  affectedProducts: Array<{ id: string; title: string; isDemo: boolean; refreshed: boolean }>;
  createdProducts: Array<{ id: string; title: string }>;
  importedAt: string;
}


