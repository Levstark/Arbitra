import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

const TONE = { core: "text-core", good: "text-good", warn: "text-warn", bad: "text-bad", info: "text-info", muted: "text-muted-foreground", default: "text-foreground" } as const;

/** A labelled number. `value` null renders "—" (unavailable), never 0. */
export function Metric({
  label,
  value,
  unit,
  hint,
  delta,
  tone = "default",
  href,
  size = "md",
  className,
  ...rest
}: {
  label: string;
  value: number | string | null;
  unit?: string;
  hint?: React.ReactNode;
  delta?: number | null;
  tone?: keyof typeof TONE;
  href?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
} & Omit<React.ComponentProps<"div">, "children">) {
  const body = (
    <>
      <p className="label-caps truncate">{label}</p>
      <p className={cn("mt-1.5 flex items-baseline gap-1 font-semibold tracking-tight tabular", size === "lg" ? "text-3xl" : size === "sm" ? "text-lg" : "text-2xl", value === null ? "text-subtle" : TONE[tone])}>
        {value === null ? "—" : value}
        {unit && value !== null ? <span className="text-xs font-medium text-muted-foreground">{unit}</span> : null}
        {typeof delta === "number" && delta !== 0 ? (
          <span className={cn("ml-1 inline-flex items-center text-xs font-medium", delta > 0 ? "text-good" : "text-bad")}>
            {delta > 0 ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownRight className="size-3.5" aria-hidden />}
            {delta > 0 ? "+" : ""}
            {delta}
          </span>
        ) : typeof delta === "number" ? (
          <Minus className="ml-1 size-3.5 text-subtle" aria-label="no change" />
        ) : null}
      </p>
      {hint ? <p className="mt-1 truncate text-[11px] text-muted-foreground">{hint}</p> : null}
    </>
  );
  return href ? (
    <Link href={href} className={cn("block min-w-0 rounded-md transition-colors hover:bg-surface-2/60 focus-visible:bg-surface-2/60", className)}>
      {body}
    </Link>
  ) : (
    <div className={cn("min-w-0", className)} {...rest}>
      {body}
    </div>
  );
}
