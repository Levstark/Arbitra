import { salesFromLifetimeAverage, salesFromSnapshots } from "@/lib/domain/sales";
import type { ListingSales, MarketplaceListing, SalesWindow } from "@/lib/domain/types";
import type { SalesDataProvider } from "./types";

/**
 * Sales data providers, in order of evidence strength:
 *
 *   1. eBay Marketplace Insights (official sold data, restricted)  → ebay/insightsProvider.ts
 *   2. CSV imports supplied by the user                              → CsvImportSalesProvider
 *   3. Our own snapshots of eBay's lifetime sold counter over time   → ObservedSnapshotSalesProvider
 *   4. Lifetime sold ÷ listing age (clearly labelled estimate)      → LifetimeAverageSalesProvider
 *
 * `CompositeSalesProvider` asks each in turn and keeps the strongest evidence per
 * listing. Listings nobody has data for are simply absent — never zero-filled.
 */

export type SnapshotLoader = (listingIds: string[]) => Promise<Map<string, Array<{ capturedAt: string; soldQuantity: number | null }>>>;

export class ObservedSnapshotSalesProvider implements SalesDataProvider {
  readonly info = {
    id: "observed-snapshots",
    label: "Our own observations",
    source: "observed" as const,
    configured: true,
    note: "Each scan records eBay's sold counter for matched listings; repeated scans turn that into real per-period sales.",
  };
  constructor(private load: SnapshotLoader) {}

  async getListingSales(listings: MarketplaceListing[]): Promise<Map<string, ListingSales>> {
    const out = new Map<string, ListingSales>();
    const ids = listings.filter((l) => l.source !== "demo").map((l) => l.listingId);
    if (!ids.length) return out;
    const snaps = await this.load(ids);
    for (const l of listings) {
      const history = [...(snaps.get(l.listingId) ?? [])];
      // include the value we just fetched as the latest observation
      if (l.lifetimeSoldQuantity !== null) history.push({ capturedAt: l.fetchedAt, soldQuantity: l.lifetimeSoldQuantity });
      const s = salesFromSnapshots(l.listingId, history);
      if (s && Object.keys(s.windows).length) out.set(l.listingId, s);
    }
    return out;
  }
}

export type CsvLoader = (
  listingIds: string[],
) => Promise<Map<string, { windows: Partial<Record<SalesWindow, number>>; lastSoldAt: string | null }>>;

export class CsvImportSalesProvider implements SalesDataProvider {
  readonly info = {
    id: "csv-import",
    label: "Your CSV imports",
    source: "csv_import" as const,
    configured: true,
    note: "Sold data you import yourself (item ID, sold date, quantity).",
  };
  constructor(private load: CsvLoader) {}

  async getListingSales(listings: MarketplaceListing[]): Promise<Map<string, ListingSales>> {
    const out = new Map<string, ListingSales>();
    const ids = listings.map((l) => l.legacyItemId ?? l.listingId);
    if (!ids.length) return out;
    const rows = await this.load(ids);
    for (const l of listings) {
      const r = rows.get(l.legacyItemId ?? l.listingId) ?? rows.get(l.listingId);
      if (!r) continue;
      out.set(l.listingId, { listingId: l.listingId, windows: r.windows, lastSoldAt: r.lastSoldAt, source: "csv_import", confidence: 0.85, method: "csv_import" });
    }
    return out;
  }
}

export class LifetimeAverageSalesProvider implements SalesDataProvider {
  readonly info = {
    id: "lifetime-average",
    label: "Lifetime average (estimate)",
    source: "estimated" as const,
    configured: true,
    note: "eBay's lifetime sold quantity ÷ listing age. An estimate of average pace, not recent sales.",
  };

  async getListingSales(listings: MarketplaceListing[]): Promise<Map<string, ListingSales>> {
    const out = new Map<string, ListingSales>();
    for (const l of listings) {
      if (l.source === "demo") continue;
      const s = salesFromLifetimeAverage(l.listingId, l.lifetimeSoldQuantity, l.itemCreationDate);
      if (s) out.set(l.listingId, s);
    }
    return out;
  }
}

export class CompositeSalesProvider {
  constructor(private providers: SalesDataProvider[]) {}

  get infos() {
    return this.providers.map((p) => p.info);
  }

  async getListingSales(listings: MarketplaceListing[]): Promise<{ sales: Map<string, ListingSales>; warnings: string[] }> {
    const merged = new Map<string, ListingSales>();
    const warnings: string[] = [];
    let remaining = listings;
    for (const p of this.providers) {
      if (!p.info.configured || !remaining.length) continue;
      try {
        const res = await p.getListingSales(remaining);
        res.forEach((v, k) => {
          if (!merged.has(k)) merged.set(k, v);
        });
        remaining = remaining.filter((l) => !merged.has(l.listingId));
      } catch (err) {
        warnings.push(`${p.info.label}: ${err instanceof Error ? err.message : "failed"} — continuing with other sources.`);
      }
    }
    return { sales: merged, warnings };
  }
}
