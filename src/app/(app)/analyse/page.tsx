import { requireUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { getHistory } from "@/lib/services/reports-service";
import { getProductDecisions } from "@/lib/services/analyst/product-case-service";
import { DEMO_CATALOG } from "@/lib/providers/demo/catalog";
import { PageHeader } from "@/components/common/page-header";
import { AnalyseForm } from "@/components/product/analyse-form";
import { AnalysisList } from "@/components/product/analysis-list";
import Link from "next/link";
import { Suspense } from "react";
import { LoadingRows } from "@/components/system/loading-rows";
import { History } from "lucide-react";
import { Panel } from "@/components/system/panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Analyse Product" };

const DEMO_NAMES: Record<string, string> = {
  B0DEMO0001: "Atomic wall clock",
  B0DEMO0002: "Portable desk fan",
  B0DEMO0003: "Halloween ghost",
  B0DEMO0004: "Bath towels 4-pack",
  B0DEMO0005: "LED strip lights",
  B0DEMO0008: "Desk organiser",
  B0DEMO0010: "Grooming glove",
};

export default async function AnalysePage({ searchParams }: { searchParams: Promise<{ url?: string; details?: string }> }) {
  const user = await requireUser();
  const { url, details } = await searchParams;
  const ctx = await getUserContext(user.id);
  let mode: "demo" | "live" | "unavailable" = "unavailable";
  try {
    mode = providersFor(ctx).mode;
  } catch {
    // banner in the layout explains
  }
  const demoProducts = mode === "demo" ? DEMO_CATALOG.filter((a) => DEMO_NAMES[a.asin]).map((a) => ({ asin: a.asin, name: DEMO_NAMES[a.asin] })) : [];
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        eyebrow="Command · Analyse"
        title="Product Analyser"
        description="Paste a product link or use your captured and imported evidence. Analyse what is known, see what is missing, and calculate only what the evidence supports. No marketplace API is required."
      />
      <AnalyseForm demoProducts={demoProducts} initialUrl={url} showDetails={details === "1"} />
      {/* recent products and their decisions stream in below the form — never blocking it */}
      <Suspense fallback={<LoadingRows rows={3} label="Loading recent products…" />}>
        <RecentProducts userId={user.id} currency={ctx.settings.currency} />
      </Suspense>
    </div>
  );
}

async function RecentProducts({ userId, currency }: { userId: string; currency: string }) {
  const seen = new Set<string>();
  const recent = (await getHistory(userId)).flatMap((g) => g.items).filter((a) => (seen.has(a.productId) ? false : (seen.add(a.productId), true))).slice(0, 8);
  if (!recent.length) return null;
  const decisions = Object.fromEntries(await getProductDecisions(userId, recent.map((a) => a.productId)).catch(() => new Map()));
  return (
    <Panel label="Recent products" icon={History} meta={<Link href="/history" className="text-core hover:underline">All history</Link>} bodyClassName="px-0 py-0">
      <AnalysisList items={recent} currency={currency} decisions={decisions} perProduct />
    </Panel>
  );
}
