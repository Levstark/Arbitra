import { Suspense } from "react";
import { LoadingRows } from "@/components/system/loading-rows";
import { VaultSettings } from "@/components/obsidian/vault-controls";
import { vaultStatus } from "@/lib/obsidian/service";
import { requireUser } from "@/lib/auth/session";
import { getSettingsPageData } from "@/lib/services/settings-service";
import { getExternalStatus } from "@/lib/services/external/status-service";
import { PageHeader } from "@/components/common/page-header";
import { DataSources } from "@/components/settings/data-sources";
import { ExternalIntelligenceSettings } from "@/components/settings/external-intelligence";
import { ResearchSettingsForm } from "@/components/settings/research-settings-form";
import { OpenAIReasoning } from "@/components/settings/openai-reasoning";
import { openAIStatus } from "@/lib/services/analyst/openai";
import { CsvImport } from "@/components/settings/csv-import";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireUser();
  const [data, external, openai] = await Promise.all([getSettingsPageData(user.id), getExternalStatus(user.id), openAIStatus(user.id)]);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader eyebrow="System · Settings" title="Settings" description="Data sources, external intelligence, research filters, scoring weights and your own fee assumptions." />
      <nav aria-label="Settings sections" className="sticky top-14 z-20 -mx-3 overflow-x-auto border-y border-border/60 bg-background/85 px-3 py-2 backdrop-blur sm:mx-0 sm:rounded-md sm:border">
        <ul className="flex gap-1 whitespace-nowrap">
          {[
            ["#data-sources", "Data sources"],
            ["#external", "External intelligence"],
            ["#knowledge-vault", "Knowledge vault"],
            ["#research", "Research filters"],
            ["#scoring", "Scoring"],
            ["#fees", "Fees & VAT"],
            ["#csv", "CSV import"],
            ["#mobile-app", "Mobile app"],
          ].map(([href, label]) => (
            <li key={href}>
              <a href={href} className="rounded px-2.5 py-1 font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase hover:bg-surface-2 hover:text-foreground">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section id="mobile-app" className="scroll-mt-28 space-y-2 rounded-lg border border-border p-4">
        <h2 className="text-lg font-semibold">Install Arbitra</h2>
        <p className="text-sm text-muted-foreground">On a supported browser, use its Install app or Add to Home Screen menu. On iPhone or iPad, open Arbitra in Safari and use Share → Add to Home Screen.</p>
        <p className="text-sm text-muted-foreground">Installation needs HTTPS (localhost works for testing). Your server must remain reachable. Production builds provide an offline notice; research, edits and actions still need a connection. Account data is not saved in the offline cache.</p>
      </section>
      <DataSources activeMode={data.activeMode} modeReason={data.modeReason} dataMode={data.dataMode} integrations={data.integrations} connections={data.connections} />
      <ExternalIntelligenceSettings initial={external} nowIso={new Date().toISOString()} />
      <OpenAIReasoning initial={openai} />
      {/* the optional local Obsidian check never holds up the rest of Settings */}
      <Suspense fallback={<LoadingRows rows={1} label="Checking Obsidian…" />}>
        <VaultStatusSection userId={user.id} />
      </Suspense>
      <ResearchSettingsForm initial={data.settings} />
      <CsvImport />
    </div>
  );
}

async function VaultStatusSection({ userId }: { userId: string }) {
  return <VaultSettings initial={await vaultStatus(userId)} />;
}
