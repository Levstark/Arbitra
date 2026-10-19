import { formatMoney } from "@/lib/domain/format";
import type { DraftEdit } from "@/lib/listings/drafts";

/**
 * How the draft reads to a buyer — built only from what is in the draft. Unset fields are shown
 * as "Not set" so nothing missing looks finished. Images show only when you confirmed reuse rights.
 */
export function ListingPreview({ edit, currency }: { edit: DraftEdit; currency: string }) {
  const notSet = <span className="text-warn">Not set</span>;
  const specifics = Object.entries(edit.itemSpecifics).filter(([, v]) => v.trim());
  const images = edit.imageRights === "owned_or_licensed" ? edit.imageUrls : [];
  return (
    <article className="space-y-4 rounded-lg border border-border bg-background p-4 text-sm" data-testid="listing-preview" aria-label="Buyer preview">
      <p className="label-caps text-muted-foreground">Preview · how buyers would read this draft (not published)</p>
      <h3 className="text-lg leading-snug font-semibold break-words">{edit.title.trim() || <span className="text-warn">Title not set</span>}</h3>
      <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <div className="mx-auto flex aspect-square w-full max-w-40 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-2 text-center text-xs text-muted-foreground sm:max-w-none">
          {images[0] ? (
            <img src={images[0]} alt="" referrerPolicy="no-referrer" className="size-full object-contain" />
          ) : (
            <span className="px-2">{edit.imageRights === "no_images" ? "Your photos will go here" : "No images with confirmed reuse rights"}</span>
          )}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
          <dt className="text-muted-foreground">Price</dt>
          <dd className="font-mono text-base font-semibold">{edit.salePrice !== null ? formatMoney(edit.salePrice, currency) : notSet}</dd>
          <dt className="text-muted-foreground">Postage</dt>
          <dd>{edit.postageCharged === null ? notSet : edit.postageCharged === 0 ? "Free" : formatMoney(edit.postageCharged, currency)}{edit.shippingService.trim() ? ` · ${edit.shippingService.trim()}` : ""}</dd>
          <dt className="text-muted-foreground">Condition</dt>
          <dd>{edit.condition.trim() || notSet}</dd>
          <dt className="text-muted-foreground">Quantity</dt>
          <dd>{edit.quantity ? `${edit.quantity} available` : notSet}</dd>
          <dt className="text-muted-foreground">Dispatch</dt>
          <dd>{edit.handlingDays !== null ? `Within ${edit.handlingDays} working day${edit.handlingDays === 1 ? "" : "s"}` : notSet}</dd>
          <dt className="text-muted-foreground">Returns</dt>
          <dd>{edit.returnsPolicy.trim() || notSet}</dd>
          <dt className="text-muted-foreground">Category</dt>
          <dd className="break-words">{edit.category.trim() || notSet}</dd>
        </dl>
      </div>
      <section>
        <h4 className="label-caps mb-1">Item specifics</h4>
        {specifics.length ? (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
            {specifics.map(([k, v]) => (
              <div key={k} className="flex gap-2 border-b border-border/50 py-1"><dt className="w-28 shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
            ))}
          </dl>
        ) : <p className="text-warn">No item specifics yet — use Fill item specifics.</p>}
      </section>
      <section>
        <h4 className="label-caps mb-1">Description</h4>
        {edit.description.trim() ? <div className="whitespace-pre-line break-words text-foreground/90">{edit.description}</div> : <p className="text-warn">No description yet.</p>}
      </section>
      {edit.keywords.length ? <p className="text-xs text-muted-foreground">Your search keywords (not shown to buyers): {edit.keywords.join(", ")}</p> : null}
    </article>
  );
}
