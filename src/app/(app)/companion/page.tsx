import { requireUser } from "@/lib/auth/session";
import { listCaptures } from "@/lib/services/companion/capture-service";
import { listCompanionTokens } from "@/lib/services/companion/token-service";
import { listProductOptions } from "@/lib/services/ingestion/import-service";
import { PageHeader } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Note } from "@/components/intelligence/shared";
import { CaptureHistory } from "@/components/companion/capture-views";
import { GenericCaptureForm } from "@/components/companion/generic-capture-form";
import { ProvenanceLegend } from "@/components/companion/provenance";
import { TokenManager } from "@/components/companion/token-manager";

export const dynamic = "force-dynamic";
export const metadata = { title: "Browser Companion" };

export default async function CompanionPage() {
  const user = await requireUser();
  const [tokens, captures, products] = await Promise.all([listCompanionTokens(user.id), listCaptures(user.id, { limit: 100 }), listProductOptions(user.id)]);
  const titles = new Map(products.map((p) => [p.id, p.title]));
  return (
    <div className="space-y-6">
      <PageHeader
        title="Browser Companion"
        description="Capture the product, listing, supplier or Google Trends page you're viewing straight into Arbitra — only when you click. Every capture keeps its provenance and is never presented as marketplace API data."
      />
      <Note>
        The companion reads <strong>only the page you choose to capture</strong>, after you click. It never runs in the background, never reads checkout, basket, sign-in or account pages, never reads form fields or reviewer names, and strips delivery addresses, postcodes, emails and phone numbers. It doesn&apos;t click, navigate, buy or solve CAPTCHAs. You review and edit everything before it&apos;s saved.
      </Note>
      <ProvenanceLegend />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Connect the Chrome extension</CardTitle>
          <CardDescription>
            In Chrome open <code className="text-xs">chrome://extensions</code>, turn on Developer mode, click <strong>Load unpacked</strong> and choose the <code className="text-xs">extension</code> folder of your Arbitra project. Then create a capture token below and paste it into the extension. Tokens can only send captures, expire after 180 days and can be revoked anytime.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <TokenManager tokens={tokens} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">2. Generic capture (any website)</CardTitle>
          <CardDescription>For a site without an adapter, or when you don&apos;t have the extension handy: type or paste what the page shows. Everything here is USER SUPPLIED; empty fields stay empty.</CardDescription>
        </CardHeader>
        <CardContent>
          <GenericCaptureForm products={products} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Capture history</CardTitle>
          <CardDescription>Every capture, newest first. Captures are observations at a moment in time — each one is kept; nothing is overwritten.</CardDescription>
        </CardHeader>
        <CardContent>
          <CaptureHistory captures={captures} titles={titles} />
        </CardContent>
      </Card>
    </div>
  );
}
