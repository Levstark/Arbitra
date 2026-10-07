import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-md border border-input bg-surface-2/70 px-3 py-1 text-base transition-[color,box-shadow,border-color] outline-none placeholder:text-subtle/80 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 tabular sm:h-9 sm:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
