"use client";

import * as React from "react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}
function SheetTrigger(props: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}
function SheetContent({ className, children, side = "left", title = "Navigation", description, ...props }: React.ComponentProps<typeof SheetPrimitive.Content> & { side?: "left" | "bottom"; title?: string; description?: string }) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          side === "left"
            ? "fixed inset-y-0 left-0 z-50 flex h-full w-[min(20rem,86vw)] flex-col overflow-y-auto border-r bg-sidebar shadow-2xl shadow-black/50 data-[state=open]:animate-in data-[state=open]:slide-in-from-left"
            : "safe-bottom fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col overflow-y-auto rounded-t-xl border-t border-border-strong/60 bg-popover shadow-2xl shadow-black/60 data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom",
          className,
        )}
        {...(description ? {} : { "aria-describedby": undefined })}
        {...props}
      >
        <SheetPrimitive.Title className="sr-only">{title}</SheetPrimitive.Title>
        {description ? <SheetPrimitive.Description className="sr-only">{description}</SheetPrimitive.Description> : null}
        {children}
        <SheetPrimitive.Close className="absolute top-3 right-3 flex size-9 items-center justify-center rounded-md opacity-70 hover:bg-accent hover:opacity-100 cursor-pointer">
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

export { Sheet, SheetTrigger, SheetContent };
