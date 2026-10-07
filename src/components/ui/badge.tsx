import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[5px] border px-1.5 py-0.5 text-[11px] leading-tight font-medium [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary/15 text-primary",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "text-muted-foreground",
        excellent: "border-excellent/30 bg-excellent/15 text-excellent",
        good: "border-good/30 bg-good/15 text-good",
        ok: "border-ok/30 bg-ok/15 text-ok",
        warn: "border-warn/30 bg-warn/15 text-warn",
        bad: "border-bad/30 bg-bad/15 text-bad",
        info: "border-info/30 bg-info/15 text-info",
        muted: "border-border bg-surface-2 text-muted-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({ className, variant, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
