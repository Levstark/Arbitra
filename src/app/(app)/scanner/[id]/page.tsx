import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getScan } from "@/lib/services/scan-service";
import { getUserContext } from "@/lib/services/settings-service";
import { ScanView } from "@/components/scanner/scan-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Scan results" };

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const [data, ctx] = await Promise.all([getScan(user.id, id), getUserContext(user.id)]);
  if (!data) notFound();
  return <ScanView initial={JSON.parse(JSON.stringify(data))} currency={ctx.settings.currency} />;
}
