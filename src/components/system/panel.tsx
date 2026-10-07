import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A console module: mono-caps label, optional title, status/meta on the right, then the body.
 * `tone` adds a thin upper accent for modules that carry a warning or a verdict.
 */
export function Panel({
  label,
  title,
  icon: Icon,
  meta,
  actions,
  tone,
  children,
  className,
  bodyClassName,
  ...rest
}: {
  label?: string;
  title?: React.ReactNode;
  icon?: LucideIcon;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  tone?: "core" | "good" | "warn" | "bad" | "info";
  children?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
} & Omit<React.ComponentProps<"section">, "title">) {
  return (
    <section
      className={cn(
        "surface-panel hud-corners relative flex min-w-0 flex-col overflow-hidden rounded-lg",
        tone && "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px",
        tone === "core" && "before:bg-core",
        tone === "good" && "before:bg-good",
        tone === "warn" && "before:bg-warn",
        tone === "bad" && "before:bg-bad",
        tone === "info" && "before:bg-info",
        className,
      )}
      {...rest}
    >
      {label || title || meta || actions ? (
        <header className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 border-b border-border/80 px-4 py-3 sm:flex-nowrap">
          <div className="min-w-0 flex-1 basis-36 sm:basis-auto">
            {label ? (
              <p className="label-caps flex items-center gap-1.5 text-core">
                {Icon ? <Icon className="size-3.5 text-core/80" aria-hidden /> : null}
                {label}
              </p>
            ) : null}
            {title ? <h2 className={cn("break-words text-[13px] font-semibold leading-snug tracking-tight", label && "mt-1")}>{title}</h2> : null}
          </div>
          {meta ? <div className="flex max-w-full flex-wrap items-center gap-2 text-[11px] text-muted-foreground">{meta}</div> : null}
          {actions ? <div className="flex max-w-full flex-wrap items-center gap-1.5">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cn("min-w-0 flex-1 px-4 py-3", bodyClassName)}>{children}</div>
    </section>
  );
}

/** A small mono-caps heading used inside panels and pages. */
export function SectionLabel({ children, className, as: As = "h3" }: { children: React.ReactNode; className?: string; as?: "h2" | "h3" | "h4" | "p" }) {
  return <As className={cn("label-caps", className)}>{children}</As>;
}
