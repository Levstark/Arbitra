import { VaultSync } from "@/components/obsidian/vault-controls";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getSellerIntelligence } from "@/lib/services/intelligence/intelligence-service";
import { SellerDossierView } from "@/components/intelligence/sellers/seller-views";

export const dynamic = "force-dynamic";
export const metadata = { title: "Seller Dossier" };

export default async function SellerDossierPage({ params }: { params: Promise<{ sellerKey: string }> }) {
  const user = await requireUser();
  const { sellerKey } = await params;
  const intel = await getSellerIntelligence(user.id, sellerKey);
  if (!intel) notFound(); // unknown seller, or not part of this user's research
  return (
    <div className="space-y-4">
      <Link href="/sellers#known-sellers" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Seller Intelligence
      </Link>
      <VaultSync id={sellerKey} seller />
      <SellerDossierView dossier={intel.dossier} performance={intel.performance} currency={intel.currency} />
    </div>
  );
}
