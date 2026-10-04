"use client";

import { useRouter } from "next/navigation";
import { CheckCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/client-api";

export function MarkReadButton() {
  const router = useRouter();
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        await api("/api/alerts/read", { method: "POST" });
        router.refresh();
      }}
    >
      <CheckCheck /> Mark all read
    </Button>
  );
}

export function AlertToggle({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={active}
        onCheckedChange={async (v) => {
          await api(`/api/alerts/${id}`, { method: "PATCH", body: { active: v } });
          router.refresh();
        }}
        aria-label="Alert active"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Delete alert"
        onClick={async () => {
          await api(`/api/alerts/${id}`, { method: "DELETE" });
          router.refresh();
        }}
      >
        <Trash2 />
      </Button>
    </div>
  );
}
