import { requireUser } from "@/lib/auth/session";
import { getSettingsPageData } from "@/lib/services/settings-service";
import { PageHeader } from "@/components/common/page-header";
import { DataSources } from "@/components/settings/data-sources";
import { ResearchSettingsForm } from "@/components/settings/research-settings-form";
import { CsvImport } from "@/components/settings/csv-import";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireUser();
  const data = await getSettingsPageData(user.id);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Settings" description="Data sources, research filters, scoring weights and your own fee assumptions." />
      <DataSources activeMode={data.activeMode} modeReason={data.modeReason} dataMode={data.dataMode} integrations={data.integrations} connections={data.connections} />
      <ResearchSettingsForm initial={data.settings} />
      <CsvImport />
    </div>
  );
}
