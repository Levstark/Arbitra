import Link from "next/link";
import type { KnownSeller } from "@/lib/services/intelligence/intelligence-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Sellers from the user's own research, with a dossier link and a no-JS compare form. */
export function KnownSellersCard({ sellers }: { sellers: KnownSeller[] }) {
  return (
    <Card id="known-sellers">
      <CardHeader>
        <CardTitle>Sellers in your research</CardTitle>
        <CardDescription>
          Sellers that compete on products you analysed or that you researched directly. Open a SELLER DOSSIER, or tick 2–6 sellers and compare them.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {sellers.length ? (
          <form method="get" action="/sellers/compare" className="space-y-3">
            <ul className="divide-y">
              {sellers.slice(0, 60).map((s) => (
                <li key={s.sellerKey} className="flex items-center gap-3 py-2 text-sm">
                  <input type="checkbox" name="ids" value={s.sellerKey} aria-label={`Compare ${s.username}`} className="size-4 accent-[var(--primary)]" />
                  <Link href={`/sellers/${s.sellerKey}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                    {s.username}
                  </Link>
                  {s.isDemo ? <Badge variant="excellent" className="text-[10px]">DEMO</Badge> : null}
                  <span className="hidden text-xs text-muted-foreground sm:inline">{s.feedbackScore === null ? "feedback —" : `${s.feedbackScore.toLocaleString("en-GB")} feedback`}</span>
                  <span className="text-xs text-muted-foreground tabular">
                    {s.productsOverlapping} product{s.productsOverlapping === 1 ? "" : "s"}
                    {s.researchedTimes ? ` · researched ${s.researchedTimes}×` : ""}
                  </span>
                </li>
              ))}
            </ul>
            <Button type="submit" size="sm" variant="outline">Compare selected sellers</Button>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">No sellers yet. Analyse a product or research a seller above and they&apos;ll appear here.</p>
        )}
      </CardContent>
    </Card>
  );
}
