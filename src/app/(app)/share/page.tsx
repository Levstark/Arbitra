import Link from "next/link";
import { redirect } from "next/navigation";
import { Share2 } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { sharedTarget } from "@/lib/pwa/share";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared to Arbitra" };

/**
 * Web Share Target: a page shared from another app on the phone. A product link goes straight to
 * Analyse Product (the same as pasting it in the search bar); anything else is shown with next steps.
 */
export default async function SharePage({ searchParams }: { searchParams: Promise<{ title?: string; text?: string; url?: string }> }) {
  await requireUser();
  const target = sharedTarget(await searchParams);
  if (target.kind === "product") redirect(`/analyse?url=${encodeURIComponent(target.url)}`);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader eyebrow="Shared to Arbitra" title="Nothing to analyse in what was shared" description="Share a product page (Amazon, a supplier's shop or an eBay listing) and Arbitra opens it in Analyse Product." />
      <Panel label="Shared" icon={Share2} title={target.kind === "text" ? "Text without a link" : "Nothing was shared"}>
        {target.kind === "text" ? <p className="rounded-md bg-surface-2/60 px-3 py-2 text-sm break-words" data-testid="shared-text">{target.text}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild><Link href="/analyse">Analyse a product</Link></Button>
          {target.kind === "text" ? <Button asChild variant="outline"><Link href={`/analyst?q=${encodeURIComponent(target.text)}`}>Ask the analyst</Link></Button> : null}
        </div>
      </Panel>
    </div>
  );
}
