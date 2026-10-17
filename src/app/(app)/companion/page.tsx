import Link from "next/link";
import { attachGuidedMarketContext } from "@/lib/companion/guided-market";
import { canonicalProductUrl } from "@/lib/domain/product-identity";
import { History, KeyRound, PenLine, PlugZap } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { listCaptures } from "@/lib/services/companion/capture-service";
import { listCompanionTokens } from "@/lib/services/companion/token-service";
import { listProductOptions } from "@/lib/services/ingestion/import-service";
import { getMarketCaptureTarget } from "@/lib/services/market/market-intelligence-service";
import { PageHeader } from "@/components/common/page-header";
import { Note } from "@/components/intelligence/shared";
import { CaptureHistory } from "@/components/companion/capture-views";
import { GenericCaptureForm } from "@/components/companion/generic-capture-form";
import { ProvenanceLegend } from "@/components/companion/provenance";
import { TokenManager } from "@/components/companion/token-manager";
import { Panel } from "@/components/system/panel";
import { Metric } from "@/components/system/metric";
import { Freshness, StatusDot } from "@/components/system/status";

export const dynamic = "force-dynamic";
export const metadata = { title: "Browser Companion" };

export default async function CompanionPage({ searchParams }: { searchParams: Promise<{ url?: string; product?: string; market?: string }> }) {
  const params = await searchParams;
  const sourceUrl = params.url ? canonicalProductUrl(params.url) : "";
  const user = await requireUser();
  const [tokens, captures, products] = await Promise.all([listCompanionTokens(user.id), listCaptures(user.id, { limit: 100 }), listProductOptions(user.id)]);
  const titles = new Map(products.map((p) => [p.id, p.title]));
  const now = new Date();
  const activeTokens = tokens.filter((t) => t.active).length;
  const lastUsed = tokens.map((t) => t.lastUsedAt).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
  const linked = captures.filter((c) => c.productId).length;
  const market = params.market === "1" && params.product ? await getMarketCaptureTarget(user.id, params.product) : null;
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Data · Browser companion"
        title="Browser Companion"
        description="Capture the product, listing, supplier or Google Trends page you're viewing straight into Arbitra — only when you click. Every capture keeps its provenance and is never presented as marketplace API data."
        status={
          <>
            <StatusDot tone={activeTokens ? "good" : "idle"} label={activeTokens ? `${activeTokens} active token${activeTokens === 1 ? "" : "s"}` : "Extension not connected"} showLabel />
            {captures[0] ? <Freshness at={captures[0].capturedAt} now={now} label="Last capture" /> : null}
          </>
        }
      />
      <Panel label="Companion status" icon={PlugZap} bodyClassName="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Metric label="Active tokens" value={activeTokens} tone={activeTokens ? "good" : "muted"} size="sm" hint={lastUsed ? `last used ${lastUsed.slice(0, 10)}` : "never used"} />
        <Metric label="Captures" value={captures.length} size="sm" hint={captures.length >= 100 ? "latest 100" : "kept, never overwritten"} />
        <Metric label="Linked to products" value={linked} size="sm" hint={`${captures.length - linked} not linked`} />
        <Metric label="Duplicates skipped" value={captures.filter((c) => c.status === "duplicate").length} size="sm" hint="same page, same values" />
      </Panel>
      <Note>
        The companion reads <strong>only the page you choose to capture</strong>, after you click. It never runs in the background, never reads checkout, basket, sign-in or account pages, never reads form fields or reviewer names, and strips delivery addresses, postcodes, emails and phone numbers. It doesn&apos;t click, navigate, buy or solve CAPTCHAs. You review and edit everything before it&apos;s saved.
      </Note>
      {sourceUrl ? <Panel label="Capture this product"><a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-core underline">Open source page</a><p className="text-sm">On the source page, click the Browser Companion extension, review the public product facts, then save. Matching ASINs automatically update the existing research record.</p>{products.some((p) => p.id === params.product) ? <Link className="inline-flex min-h-11 items-center text-core underline" href={`/products/${params.product}`}>Return to product and refresh</Link> : null}</Panel> : null}
      {market ? (
        <Panel label="Capture eBay market data" title={market.title} data-testid="market-capture-steps">
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>
              <a href={attachGuidedMarketContext(market.sold, market.id, "sold")} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-medium text-core underline" data-testid="market-sold-link">
                Open eBay UK sold results for “{market.query}”
              </a>
              <span className="block text-xs text-muted-foreground">Sold and completed listings, most recently ended first. Edit the search on eBay if it shows other products.</span>
            </li>
            <li>
              Click the Browser Companion. <strong>{market.title.length > 60 ? `${market.title.slice(0, 57)}…` : market.title}</strong> is linked automatically. Review and save, then choose <strong>OPEN ACTIVE SEARCH</strong>.
            </li>
            <li>
              <a href={attachGuidedMarketContext(market.active, market.id, "active")} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-medium text-core underline" data-testid="market-active-link">
                Open the active listings
              </a>{" "}
              and save the active evidence. Choose RETURN TO ARBITRA to see the updated product.
            </li>
            <li>Come back in a few days and capture the sold results again. Each capture is kept as history; nothing is overwritten.</li>
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">
            eBay shows about 90 days of sold results, and only what is on the page you capture counts — a single page is never treated as the whole market. Every row is checked against this product; similar items, parts and multipacks are kept but never counted as its sales.
            {market.snapshots ? ` ${market.snapshots} market capture${market.snapshots === 1 ? "" : "s"} saved for this product so far.` : ""}
          </p>
          <Link className="inline-flex min-h-11 items-center text-sm text-core underline" href={`/products/${market.id}`}>
            Return to the product
          </Link>
        </Panel>
      ) : null}
      <ProvenanceLegend />

      <Panel label="Step 1" title="Connect the Chrome extension" icon={KeyRound}>
        <p className="mb-4 text-sm text-muted-foreground">
          In Chrome open <code className="rounded bg-surface-2 px-1 font-mono text-xs">chrome://extensions</code>, turn on Developer mode, click <strong>Load unpacked</strong> and choose the <code className="rounded bg-surface-2 px-1 font-mono text-xs">extension</code> folder of your Arbitra project. Then create a capture token below and paste it into the extension. Tokens can only send captures, expire after 180 days and can be revoked anytime.
        </p>
        <TokenManager tokens={tokens} />
      </Panel>

      <Panel label="Step 2" title="Generic capture (any website)" icon={PenLine}>
        <p className="mb-4 text-sm text-muted-foreground">For a site without an adapter, or when you don&apos;t have the extension handy: type or paste what the page shows. Everything here is USER SUPPLIED; empty fields stay empty.</p>
        <GenericCaptureForm products={products} initialUrl={sourceUrl} initialProduct={params.product} />
      </Panel>

      <Panel label="Observations" title="Capture history" icon={History} meta={<span className="font-mono tabular">{captures.length}</span>}>
        <p className="mb-3 text-sm text-muted-foreground">Every capture, newest first. Captures are observations at a moment in time — each one is kept; nothing is overwritten.</p>
        <CaptureHistory captures={captures} titles={titles} />
      </Panel>
    </div>
  );
}
