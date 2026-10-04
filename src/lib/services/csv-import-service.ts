import "server-only";
import { getDb, schema } from "@/lib/db/client";
import { AppError } from "@/lib/api/errors";
import { recordUsage } from "@/lib/security/rate-limit";
import { getUserContext } from "./settings-service";
import { chunks } from "./listing-repository";

/**
 * Import sold data you obtained legitimately (e.g. your own sales reports or a
 * licensed research tool's export). Expected columns (header names are flexible):
 *   item_id (eBay item number), sold_date, quantity [, title] [, price]
 * Each row becomes a `csv_import` sales observation for that item; the analysis
 * then uses it as "CSV import" sold data for matching listings.
 */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const ALIASES: Record<string, string[]> = {
  itemId: ["item_id", "itemid", "item number", "item_number", "item no", "listing id", "listing_id", "ebay item id"],
  soldDate: ["sold_date", "sold date", "date sold", "sale date", "date", "order date", "paid date"],
  quantity: ["quantity", "qty", "quantity sold", "sold quantity", "units"],
  title: ["title", "item title", "listing title"],
  price: ["price", "sold price", "sale price", "item price"],
};

function parseDate(v: string): Date | null {
  const t = v.trim();
  if (!t) return null;
  // dd/mm/yyyy (UK) or dd-mm-yyyy
  const uk = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (uk) {
    const year = Number(uk[3].length === 2 ? `20${uk[3]}` : uk[3]);
    const d = new Date(Date.UTC(year, Number(uk[2]) - 1, Number(uk[1])));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function importSalesCsv(userId: string, csv: string) {
  const ctx = await getUserContext(userId);
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new AppError("VALIDATION", "The CSV needs a header row and at least one data row.");
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (key: keyof typeof ALIASES) => header.findIndex((h) => ALIASES[key].includes(h));
  const iItem = col("itemId");
  const iDate = col("soldDate");
  const iQty = col("quantity");
  const iTitle = col("title");
  const iPrice = col("price");
  if (iItem < 0 || iDate < 0) throw new AppError("VALIDATION", "Couldn't find the item ID and sold date columns. Use headers like: item_id, sold_date, quantity, title, price.");

  const errors: string[] = [];
  const parsed: Array<{ itemId: string; soldAt: Date; qty: number; title: string | null; price: number | null }> = [];
  rows.slice(1).forEach((r, idx) => {
    const itemId = (r[iItem] ?? "").replace(/\D/g, "");
    const soldAt = parseDate(r[iDate] ?? "");
    const qty = iQty >= 0 ? Number((r[iQty] ?? "1").replace(/[^\d.]/g, "")) || 1 : 1;
    if (!itemId || itemId.length < 9) return errors.push(`Row ${idx + 2}: missing or invalid eBay item number`);
    if (!soldAt) return errors.push(`Row ${idx + 2}: unreadable sold date`);
    if (soldAt.getTime() > Date.now() + 86_400_000) return errors.push(`Row ${idx + 2}: sold date is in the future`);
    parsed.push({ itemId, soldAt, qty, title: iTitle >= 0 ? r[iTitle]?.trim() || null : null, price: iPrice >= 0 ? Number((r[iPrice] ?? "").replace(/[^\d.]/g, "")) || null : null });
  });
  if (parsed.length > 20_000) throw new AppError("VALIDATION", "Please import at most 20,000 rows at a time.");
  if (!parsed.length) throw new AppError("VALIDATION", `No valid rows found. ${errors.slice(0, 3).join("; ")}`);

  const db = await getDb();
  const marketplace = ctx.settings.ebayMarketplace;
  const items = [...new Map(parsed.map((p) => [p.itemId, p])).values()];
  const idMap = new Map<string, string>();
  for (const chunk of chunks(items, 100)) {
    const res = await db
      .insert(schema.marketplaceListings)
      .values(
        chunk.map((p) => ({
          marketplace,
          listingId: `v1|${p.itemId}|0`,
          legacyItemId: p.itemId,
          title: p.title ?? `eBay item ${p.itemId}`,
          price: p.price,
          currency: ctx.settings.currency,
          dataSource: "csv_import",
          active: false,
        })),
      )
      .onConflictDoUpdate({ target: [schema.marketplaceListings.marketplace, schema.marketplaceListings.listingId], set: { lastSeenAt: new Date() } })
      .returning({ id: schema.marketplaceListings.id, legacy: schema.marketplaceListings.legacyItemId });
    res.forEach((r) => r.legacy && idMap.set(r.legacy, r.id));
  }
  const obs = parsed
    .filter((p) => idMap.has(p.itemId))
    .map((p) => ({
      listingUuid: idMap.get(p.itemId)!,
      userId,
      soldQuantity: p.qty,
      periodStart: p.soldAt,
      periodEnd: p.soldAt,
      windowDays: null,
      lastSoldAt: p.soldAt,
      dataSource: "csv_import",
      method: "csv_import",
      confidence: 0.85,
    }));
  for (const chunk of chunks(obs, 500)) await db.insert(schema.salesObservations).values(chunk);
  await recordUsage(userId, "csv_import");
  return { imported: obs.length, items: items.length, skipped: errors.length, errors: errors.slice(0, 10) };
}
