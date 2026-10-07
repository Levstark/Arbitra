import Link from "next/link";
import { ArrowLeft, GitCompare } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { compareKnownSellers } from "@/lib/services/intelligence/intelligence-service";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { SellerComparisonView } from "@/components/intelligence/sellers/seller-views";

export const dynamic = "force-dynamic";
export const metadata = { title: "Compare Sellers" };

export default async function CompareSellersPage({ searchParams }: { searchParams: Promise<{ ids?: string | string[] }> }) {
  const user = await requireUser();
  const { ids } = await searchParams;
  const keys = (Array.isArray(ids) ? ids : (ids ?? "").split(",")).map((s) => s.trim()).filter(Boolean);
  const result = keys.length >= 2 ? await compareKnownSellers(user.id, keys) : null;
  return (
    <div className="space-y-4">
      <Link href="/sellers#known-sellers" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Seller Intelligence
      </Link>
      <PageHeader eyebrow="Intelligence · Seller comparison" title="Compare sellers" description="Side-by-side seller intelligence from your own research." />
      {result ? (
        <SellerComparisonView comparison={result.comparison} currency={result.currency} />
      ) : (
        <EmptyState
          icon={GitCompare}
          title="Pick at least two sellers"
          description="Tick two to six sellers in “Sellers in your research” to compare them. Only sellers that appear in your own research can be compared."
          action={
            <Button asChild variant="outline">
              <Link href="/sellers#known-sellers">Choose sellers</Link>
            </Button>
          }
        />
      )}
    </div>
  );
}
