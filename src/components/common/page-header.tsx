/**
 * Module header for every page: a mono-caps "where am I" eyebrow, the title, one line of
 * purpose, and actions. `status` is a slot for live state (data mode, freshness, run status).
 */
export function PageHeader({ title, description, actions, eyebrow, status }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; eyebrow?: string; status?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        {eyebrow ? <p className="label-caps">{eyebrow}</p> : null}
        <h1 className="text-xl font-semibold tracking-tight text-balance sm:text-[22px]">{title}</h1>
        {description ? <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{description}</p> : null}
        {status ? <div className="flex flex-wrap items-center gap-2 pt-0.5">{status}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
