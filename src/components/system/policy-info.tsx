import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A small, neutral "Marketplace policy ⓘ" disclosure. Closed by default; opens to the one
 * sentence that applies. Replaces the large inline warning paragraph — the rule is still shown,
 * just once and quietly.
 */
export function PolicyInfo({ note, className, testId = "marketplace-policy" }: { note: string; className?: string; testId?: string }) {
  return (
    <details className={cn("group text-xs", className)} data-testid={testId}>
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-core pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        Marketplace policy <Info className="size-3.5" aria-hidden />
        <span className="sr-only"> — show the eBay rule that applies</span>
      </summary>
      <p className="mt-1 max-w-prose leading-relaxed text-muted-foreground" data-testid={`${testId}-text`}>
        {note}
      </p>
    </details>
  );
}
