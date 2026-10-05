"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteImportRequest } from "./import-client";

/** Two-step delete (no browser confirm dialog): removes the import's records; stored observations keep their history. */
export function DeleteImportButton({ importId }: { importId: string }) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (error) return <span className="text-[11px] text-bad">{error}</span>;
  return (
    <Button
      size="sm"
      variant={armed ? "destructive" : "ghost"}
      disabled={busy}
      onClick={async () => {
        if (!armed) {
          setArmed(true);
          setTimeout(() => setArmed(false), 4000);
          return;
        }
        setBusy(true);
        try {
          await deleteImportRequest(importId);
          router.refresh();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Delete failed");
        } finally {
          setBusy(false);
        }
      }}
      aria-label={armed ? "Confirm delete import" : "Delete import"}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
      {armed ? "Confirm" : null}
    </Button>
  );
}
