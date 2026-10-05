"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { INBOX_TABS, type InboxTab } from "./tabs-config";

/** Tab strip for the Data Inbox; the active tab is mirrored to `?tab=` so links and refreshes keep it. */
export function DataInboxTabs({ initial, panels }: { initial: InboxTab; panels: Record<InboxTab, React.ReactNode> }) {
  return (
    <Tabs
      defaultValue={initial}
      onValueChange={(v) => {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", v);
        window.history.replaceState(null, "", url.toString());
      }}
    >
      <TabsList className="h-auto flex-wrap">
        {INBOX_TABS.map((t) => (
          <TabsTrigger key={t.id} value={t.id} data-testid={`tab-${t.id}`}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {INBOX_TABS.map((t) => (
        <TabsContent key={t.id} value={t.id} className="space-y-4">
          {panels[t.id]}
        </TabsContent>
      ))}
    </Tabs>
  );
}
