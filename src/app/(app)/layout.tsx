import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getUserContext, providersFor } from "@/lib/services/settings-service";
import { unreadAlertCount } from "@/lib/services/alert-service";
import { Sidebar } from "@/components/app-shell/sidebar";
import { Topbar } from "@/components/app-shell/topbar";
import { DemoBanner } from "@/components/app-shell/demo-banner";
import { MobileTabbar } from "@/components/app-shell/mobile-tabbar";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = await getUserContext(user.id);
  let mode: "demo" | "live" | "unavailable" = "unavailable";
  let reason = "";
  try {
    const p = providersFor(ctx);
    mode = p.mode;
    reason = p.warnings[0] ?? "";
  } catch (err) {
    reason = err instanceof Error ? err.message : "";
  }
  const unread = await unreadAlertCount(user.id);
  return (
    <div className="bg-console flex min-h-screen">
      <a href="#main" className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <Sidebar unreadAlerts={unread} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar email={user.email} mode={mode} unreadAlerts={unread} />
        {mode === "demo" ? <DemoBanner reason={reason} /> : null}
        {mode === "unavailable" ? (
          <div className="border-b border-bad/30 bg-bad/10 px-4 py-2 text-center text-xs text-bad md:px-6" role="status">
            {reason || "No marketplace data source is configured."}
          </div>
        ) : null}
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1480px] flex-1 px-3 pt-5 pb-28 outline-none sm:px-5 md:px-8 md:pt-7 lg:pb-10">
          {children}
        </main>
      </div>
      <MobileTabbar />
    </div>
  );
}
