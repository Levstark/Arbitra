import Link from "next/link";
import { Users } from "lucide-react";
import type { KnownSeller } from "@/lib/services/intelligence/intelligence-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/system/panel";

/** Sellers from the user's own research, with a dossier link and a no-JS compare form. */
export function KnownSellersCard({ sellers }: { sellers: KnownSeller[] }) {
  return (
    <Panel id="known-sellers" label="Sellers in your research" icon={Users} meta={sellers.length ? <span className="font-mono tabular">{sellers.length}</span> : null} bodyClassName="px-0 py-0" className="scroll-mt-24">
      <p className="border-b border-border/60 px-4 py-2 text-xs text-muted-foreground">
        Sellers that compete on products you analysed or that you researched directly. Open a SELLER DOSSIER, or tick 2–6 sellers and compare them.
      </p>
      {sellers.length ? (
        <form method="get" action="/sellers/compare">
          <ul className="divide-y divide-border/60">
            {sellers.slice(0, 60).map((s) => (
              <li key={s.sellerKey} className="flex items-center gap-3 px-4 py-2 text-sm transition-colors hover:bg-surface-2/40">
                <input type="checkbox" name="ids" value={s.sellerKey} aria-label={`Compare ${s.username}`} className="size-4 shrink-0 accent-[var(--core)]" />
                <Link href={`/sellers/${s.sellerKey}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                  {s.username}
                </Link>
                {s.isDemo ? (
                  <Badge variant="excellent" className="text-[10px]">
                    DEMO
                  </Badge>
                ) : null}
                <span className="hidden font-mono text-[11px] text-muted-foreground tabular sm:inline">{s.feedbackScore === null ? "feedback —" : `${s.feedbackScore.toLocaleString("en-GB")} feedback`}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  {s.productsOverlapping} product{s.productsOverlapping === 1 ? "" : "s"}
                  {s.researchedTimes ? ` · researched ${s.researchedTimes}×` : ""}
                </span>
              </li>
            ))}
          </ul>
          <div className="sticky bottom-20 flex items-center justify-between gap-2 border-t border-border/70 bg-surface-1/95 px-4 py-2.5 backdrop-blur lg:bottom-0">
            <span className="text-[11px] text-muted-foreground">Tick 2–6 sellers</span>
            <Button type="submit" size="sm" variant="outline">
              Compare selected sellers
            </Button>
          </div>
        </form>
      ) : (
        <p className="px-4 py-6 text-sm text-muted-foreground">No sellers yet. Analyse a product or research a seller above and they&apos;ll appear here.</p>
      )}
    </Panel>
  );
}
