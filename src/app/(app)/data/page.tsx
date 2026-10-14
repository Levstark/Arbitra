import { demoEnvironment } from "@/lib/data-policy";
import { requireUser } from "@/lib/auth/session";
import { STALE_DAYS } from "@/lib/intelligence/evidence";
import { getOwnBusiness, listImportedRecords, listImports, listProductOptions } from "@/lib/services/ingestion/import-service";
import { getUserContext } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { Note } from "@/components/intelligence/shared";
import { EvidenceBadges } from "@/components/intelligence/evidence-badge";
import { ResearchCaptureForm, SupplierCaptureForm } from "@/components/data-inbox/capture-forms";
import { DataInboxTabs } from "@/components/data-inbox/data-inbox-tabs";
import { INBOX_TABS, type InboxTab } from "@/components/data-inbox/tabs-config";
import { ImportUploader } from "@/components/data-inbox/import-uploader";
import { OwnBusinessView } from "@/components/data-inbox/own-business-view";
import { ImportHistoryList, ResearchList, SupplierList, TrendList } from "@/components/data-inbox/record-lists";
import { Database } from "lucide-react";
import { Panel } from "@/components/system/panel";
import { Metric } from "@/components/system/metric";
import { Freshness } from "@/components/system/status";

export const dynamic = "force-dynamic";
export const metadata = { title: "Data Inbox" };

const ageDays = (d: Date, now: Date) => (now.getTime() - d.getTime()) / 86_400_000;

export default async function DataInboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const tabParam = typeof sp.tab === "string" ? sp.tab : "";
  const initial: InboxTab = (INBOX_TABS.find((t) => t.id === tabParam)?.id ?? "import") as InboxTab;
  const now = new Date();
  const [ctx, products, imports, ownBusiness, research, supplier, trends] = await Promise.all([
    getUserContext(user.id),
    listProductOptions(user.id),
    listImports(user.id, 100),
    getOwnBusiness(user.id),
    listImportedRecords(user.id, "research", 100),
    listImportedRecords(user.id, "supplier", 100),
    listImportedRecords(user.id, "trends", 50),
  ]);
  const titles = new Map(products.map((p) => [p.id, p.title]));
  const currency = ctx.settings.currency;
  const marketplace = ctx.settings.ebayMarketplace;

  const researchRows = (research as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    query: r.query as string,
    periodLabel: (r.periodLabel as string | null) ?? null,
    avgSoldPrice: (r.avgSoldPrice as number | null) ?? null,
    sellThroughPct: (r.sellThroughPct as number | null) ?? null,
    totalSold: (r.totalSold as number | null) ?? null,
    sellerCount: (r.sellerCount as number | null) ?? null,
    currency: r.currency as string,
    observedAt: (r.observedAt as Date).toISOString(),
    productId: (r.productId as string | null) ?? null,
    productTitle: r.productId ? (titles.get(r.productId as string) ?? null) : null,
    stale: ageDays(r.observedAt as Date, now) > STALE_DAYS.research,
  }));
  const supplierRows = (supplier as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    supplier: r.supplier as string,
    title: r.title as string,
    price: (r.price as number | null) ?? null,
    postage: (r.postage as number | null) ?? null,
    currency: r.currency as string,
    stockStatus: r.stockStatus as string,
    deliveryEstimate: (r.deliveryEstimate as string | null) ?? null,
    observedAt: (r.observedAt as Date).toISOString(),
    productId: (r.productId as string | null) ?? null,
    productTitle: r.productId ? (titles.get(r.productId as string) ?? null) : null,
    stale: ageDays(r.observedAt as Date, now) > STALE_DAYS.supplier,
  }));
  const trendRows = (trends as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    keyword: r.keyword as string,
    geo: (r.geo as string | null) ?? null,
    dateFrom: (r.dateFrom as Date).toISOString(),
    dateTo: (r.dateTo as Date).toISOString(),
    direction: r.direction as string,
    changePct: (r.changePct as number | null) ?? null,
    latestValue: (r.latestValue as number | null) ?? null,
    points: Array.isArray(r.points) ? r.points.length : 0,
    observedAt: (r.observedAt as Date).toISOString(),
    productId: (r.productId as string | null) ?? null,
    productTitle: r.productId ? (titles.get(r.productId as string) ?? null) : null,
  }));

  const uploaderProps = { products, defaultCurrency: currency, marketplace };
  const staleCount = researchRows.filter((r) => r.stale).length + supplierRows.filter((r) => r.stale).length;
  const lastImport = imports[0]?.importedAt ?? null;
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Data · Inbox"
        title="Data Inbox"
        description="Bring your own real data into Arbitra — Seller Hub reports, eBay Product Research figures, supplier captures and Google Trends exports. Drag a file → preview → validate → import → your intelligence updates."
        status={lastImport ? <Freshness at={lastImport} now={now} label="Last import" /> : <span className="text-[11px] text-muted-foreground">No imports yet</span>}
      />
      <Panel label="Evidence on file" icon={Database} bodyClassName="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="inbox-evidence">
        <Metric label="Own store" value={ownBusiness.hasData ? (ownBusiness.stale ? "Stale" : "Verified") : null} tone={ownBusiness.hasData ? (ownBusiness.stale ? "warn" : "good") : "muted"} size="sm" hint={ownBusiness.hasData ? "Seller Hub reports" : "not imported"} />
        <Metric label="Imports" value={imports.length} size="sm" hint={imports.length >= 100 ? "latest 100" : "files, pastes and captures"} />
        <Metric label="Product research" value={researchRows.length} size="sm" hint="eBay research rows" />
        <Metric label="Supplier captures" value={supplierRows.length} size="sm" hint="price · stock · delivery" />
        <Metric label="Trend series" value={trendRows.length} size="sm" hint="search interest — not sales" />
        <Metric label="Stale records" value={staleCount} tone={staleCount ? "warn" : "default"} size="sm" hint="past freshness window" />
      </Panel>
      <Note>
        Files are read <strong>on your device</strong>: buyer names, addresses, emails and phone numbers are removed before anything is uploaded, and the original file is never sent. Every record keeps its provenance (source, import date, observation date, confidence) and is treated as <strong>historical, never live</strong>. Imported data feeds real products only — it is never mixed with demo data.
      </Note>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        Provenance badges used across Arbitra:
        <EvidenceBadges badges={["VERIFIED_OWN_SALES", "SELLER_HUB_REPORT", "EBAY_PRODUCT_RESEARCH", "SUPPLIER_OBSERVATION", "GOOGLE_TRENDS", "USER_SUPPLIED", "INFERRED", ...(demoEnvironment() ? ["DEMO_DATA" as const] : [])]} />
      </div>
      <DataInboxTabs
        initial={initial}
        panels={{
          import: (
            <ImportUploader
              {...uploaderProps}
              allowCreateProducts
              title="Import any supported file"
              hint="Seller Hub orders / transactions, listings, traffic and Promoted Listings reports; Product Research or supplier spreadsheets (CSV, XLSX, JSON); Google Trends CSV exports. The type is detected automatically — you can override it."
            />
          ),
          "seller-hub": (
            <>
              <ImportUploader
                {...uploaderProps}
                kinds={["seller_hub_orders", "seller_hub_listings", "seller_hub_traffic", "seller_hub_marketing"]}
                title="Import a Seller Hub report"
                hint="Seller Hub → Orders → Download report (orders or transactions), Listings → Download, Performance → Traffic, Marketing → Promoted Listings report. Your own sales link to a product when the custom label (SKU) is its ASIN."
              />
              <OwnBusinessView ob={ownBusiness} />
            </>
          ),
          research: (
            <>
              <ResearchCaptureForm products={products} />
              <ImportUploader {...uploaderProps} kinds={["product_research"]} title="Import Product Research rows from a spreadsheet" hint="Use columns like: query, period, avg sold price, sell through %, total sold, total sellers, avg shipping, free shipping %, trend, notes." />
              <ResearchList rows={researchRows} />
            </>
          ),
          supplier: (
            <>
              <SupplierCaptureForm products={products} />
              <ImportUploader {...uploaderProps} kinds={["supplier_products"]} allowCreateProducts title="Import supplier products from a spreadsheet" hint="Columns: supplier, product url, supplier sku / asin, title, price, postage, estimated delivery, stock status, variation, brand." />
              <SupplierList rows={supplierRows} />
            </>
          ),
          trends: (
            <>
              <ImportUploader {...uploaderProps} kinds={["google_trends"]} title="Import a Google Trends export" hint="On trends.google.com, open your search and use the download (CSV) button on “Interest over time”. One signal only — never treated as sales." />
              <TrendList rows={trendRows} />
            </>
          ),
          history: <ImportHistoryList imports={imports} />,
        }}
      />
    </div>
  );
}
