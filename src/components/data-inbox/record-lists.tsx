import Link from "next/link";
import type { ImportOutcome } from "@/lib/ingestion/outcome";
import { TRENDS_CAVEAT } from "@/lib/ingestion/trends";
import { EvidenceBadgeView } from "@/components/intelligence/evidence-badge";
import { ConfidenceBadge } from "@/components/intelligence/shared";
import { Badge } from "@/components/ui/badge";
import { DeleteImportButton } from "./delete-import-button";

/** Serializable row shapes the Data Inbox page passes down (dates as ISO strings). */
export interface ResearchRowView {
  id: string;
  query: string;
  periodLabel: string | null;
  avgSoldPrice: number | null;
  sellThroughPct: number | null;
  totalSold: number | null;
  sellerCount: number | null;
  currency: string;
  observedAt: string;
  productId: string | null;
  productTitle: string | null;
  stale: boolean;
}
export interface SupplierRowView {
  id: string;
  supplier: string;
  title: string;
  price: number | null;
  postage: number | null;
  currency: string;
  stockStatus: string;
  deliveryEstimate: string | null;
  observedAt: string;
  productId: string | null;
  productTitle: string | null;
  stale: boolean;
}
export interface TrendRowView {
  id: string;
  keyword: string;
  geo: string | null;
  dateFrom: string;
  dateTo: string;
  direction: string;
  changePct: number | null;
  latestValue: number | null;
  points: number;
  observedAt: string;
  productId: string | null;
  productTitle: string | null;
}

const money = (n: number | null, cur: string) => (n === null ? "—" : `${cur === "GBP" ? "£" : `${cur} `}${n.toFixed(2)}`);
const th = "px-2 py-1.5 text-left font-medium";
const td = "px-2 py-1.5";

function ProductLink({ id, title }: { id: string | null; title: string | null }) {
  if (!id) return <span className="text-muted-foreground">not linked</span>;
  return (
    <Link className="text-primary underline" href={`/products/${id}`}>
      {title && title.length > 40 ? `${title.slice(0, 37)}…` : (title ?? "product")}
    </Link>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">{children}</p>;
}

export function ResearchList({ rows }: { rows: ResearchRowView[] }) {
  if (!rows.length) return <Empty>No Product Research captured yet.</Empty>;
  return (
    <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none" data-testid="research-list">
      <table className="w-full text-xs">
        <thead className="bg-surface-2/70">
          <tr>
            {["Captured", "Query", "Period", "Avg sold", "Sell-through", "Sold", "Sellers", "Product", "Source"].map((h) => (
              <th key={h} className={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t">
              <td className={td}>
                {r.observedAt.slice(0, 10)} {r.stale ? <Badge variant="warn" className="text-[9px]">stale</Badge> : null}
              </td>
              <td className={`${td} max-w-56 truncate`}>{r.query}</td>
              <td className={td}>{r.periodLabel ?? "—"}</td>
              <td className={td}>{money(r.avgSoldPrice, r.currency)}</td>
              <td className={td}>{r.sellThroughPct === null ? "—" : `${r.sellThroughPct}%`}</td>
              <td className={td}>{r.totalSold ?? "—"}</td>
              <td className={td}>{r.sellerCount ?? "—"}</td>
              <td className={td}>
                <ProductLink id={r.productId} title={r.productTitle} />
              </td>
              <td className={td}>
                <EvidenceBadgeView badge="EBAY_PRODUCT_RESEARCH" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SupplierList({ rows }: { rows: SupplierRowView[] }) {
  if (!rows.length) return <Empty>No supplier captures yet.</Empty>;
  return (
    <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none" data-testid="supplier-list">
      <table className="w-full text-xs">
        <thead className="bg-surface-2/70">
          <tr>
            {["Captured", "Supplier", "Title", "Price", "Postage", "Stock", "Delivery", "Product", "Source"].map((h) => (
              <th key={h} className={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t">
              <td className={td}>
                {r.observedAt.slice(0, 16).replace("T", " ")} {r.stale ? <Badge variant="warn" className="text-[9px]">stale</Badge> : null}
              </td>
              <td className={td}>{r.supplier}</td>
              <td className={`${td} max-w-56 truncate`}>{r.title}</td>
              <td className={td}>{money(r.price, r.currency)}</td>
              <td className={td}>{money(r.postage, r.currency)}</td>
              <td className={td}>
                <Badge variant={r.stockStatus === "out_of_stock" ? "bad" : r.stockStatus === "low_stock" ? "warn" : r.stockStatus === "in_stock" ? "good" : "muted"} className="text-[10px]">
                  {r.stockStatus.replace(/_/g, " ")}
                </Badge>
              </td>
              <td className={td}>{r.deliveryEstimate ?? "—"}</td>
              <td className={td}>
                <ProductLink id={r.productId} title={r.productTitle} />
              </td>
              <td className={td}>
                <EvidenceBadgeView badge="SUPPLIER_OBSERVATION" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TrendList({ rows }: { rows: TrendRowView[] }) {
  if (!rows.length) return <Empty>No Google Trends exports imported yet.</Empty>;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{TRENDS_CAVEAT}</p>
      <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none" data-testid="trend-list">
        <table className="w-full text-xs">
          <thead className="bg-surface-2/70">
            <tr>
              {["Keyword", "Region", "Dates", "Points", "Latest", "Direction", "Change", "Product", "Source"].map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td className={td}>{r.keyword}</td>
                <td className={td}>{r.geo ?? "Worldwide"}</td>
                <td className={td}>
                  {r.dateFrom.slice(0, 10)} → {r.dateTo.slice(0, 10)}
                </td>
                <td className={td}>{r.points}</td>
                <td className={td}>{r.latestValue ?? "—"}</td>
                <td className={td}>
                  <Badge variant={r.direction === "rising" ? "good" : r.direction === "falling" ? "bad" : "muted"} className="text-[10px]">
                    {r.direction}
                  </Badge>
                </td>
                <td className={td}>{r.changePct === null ? "—" : `${r.changePct >= 0 ? "+" : ""}${r.changePct}%`}</td>
                <td className={td}>
                  <ProductLink id={r.productId} title={r.productTitle} />
                </td>
                <td className={td}>
                  <EvidenceBadgeView badge="GOOGLE_TRENDS" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ImportHistoryList({ imports }: { imports: ImportOutcome[] }) {
  if (!imports.length) return <Empty>No imports yet. Everything you import or capture is listed here with its provenance.</Empty>;
  return (
    <div tabIndex={0} className="overflow-x-auto rounded-md border border-border/70 focus-visible:ring-2 focus-visible:ring-core/40 focus-visible:outline-none" data-testid="import-history">
      <table className="w-full text-xs">
        <thead className="bg-surface-2/70">
          <tr>
            {["Imported", "Type", "File / source", "Imported", "Skipped", "Duplicates", "Warnings", "Confidence", "Privacy", "Products", ""].map((h, i) => (
              <th key={`${h}-${i}`} className={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {imports.map((i) => (
            <tr key={i.importId} className="border-t align-top">
              <td className={td}>{i.importedAt.slice(0, 16).replace("T", " ")}</td>
              <td className={td}>
                {i.kindLabel}
                {i.stale ? <Badge variant="warn" className="ml-1 text-[9px]">stale</Badge> : null}
                {i.status === "open" ? <Badge variant="muted" className="ml-1 text-[9px]">incomplete</Badge> : null}
              </td>
              <td className={`${td} max-w-40 truncate`}>{i.fileName ?? (i.sourceType === "manual" ? "Capture form" : i.sourceType)}</td>
              <td className={`${td} tabular-nums`}>{i.rowsImported}</td>
              <td className={`${td} tabular-nums`}>{i.rowsSkipped}</td>
              <td className={`${td} tabular-nums`}>{i.duplicates}</td>
              <td className={`${td} tabular-nums`}>{i.warnings}</td>
              <td className={td}>{i.confidence ? <ConfidenceBadge confidence={{ level: i.confidence.level as "HIGH", score: i.confidence.score, reasons: i.confidence.reasons }} prefix={null} /> : "—"}</td>
              <td className={td}>{i.piiColumnsRemoved.length ? <span className="text-good">{i.piiColumnsRemoved.length} buyer column{i.piiColumnsRemoved.length === 1 ? "" : "s"} removed</span> : <span className="text-muted-foreground">none found</span>}</td>
              <td className={td}>{i.affectedProducts.length || "—"}</td>
              <td className={td}>
                <DeleteImportButton importId={i.importId} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
