"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import type { ListingDraftRecord } from "@/lib/listings/drafts";

/**
 * SAVE DRAFT from Listing Studio: creates a saved listing draft for this product (from its stored
 * facts), carries the title and price chosen here, and reopens it in the full draft editor.
 */
export function SaveListingDraft({ productId, title, price }: { productId: string; title: string; price: number | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const { drafts } = await api<{ drafts: ListingDraftRecord[] }>("/api/listing-drafts", { body: { references: [productId] } });
      const d = drafts[0];
      if (!d) throw new Error("The draft could not be created.");
      const edit = { ...d.edit, ...(title.trim() ? { title: title.trim().slice(0, 120) } : {}), ...(price !== null && price > 0 ? { salePrice: price } : {}) };
      await api("/api/listing-drafts", { method: "PUT", body: { id: d.id, revision: d.revision, edit } });
      toast.success("Draft saved — opening the editor");
      router.push(`/studio/bulk?draft=${d.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the draft");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button type="button" onClick={save} disabled={busy} data-testid="listing-save-draft">
      {busy ? <Loader2 className="animate-spin" /> : <Save />} Save draft
    </Button>
  );
}
