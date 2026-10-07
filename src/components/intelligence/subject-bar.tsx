import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ProductPicker } from "./product-picker";

/**
 * The "what am I working on" strip shared by the studios and tools: one analysed product,
 * chosen from the user's own research, with a link back to its full product page.
 */
export function SubjectBar({ products, value, label = "Subject", placeholder, param }: { products: Array<{ productId: string; title: string; isDemo?: boolean }>; value: string | null; label?: string; placeholder?: string; param?: string }) {
  return (
    <div className="surface-panel flex flex-col gap-2 rounded-lg px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3 sm:px-4" data-testid="subject-bar">
      <span className="label-caps shrink-0">{label}</span>
      <div className="min-w-0 flex-1">
        <ProductPicker products={products} value={value} placeholder={placeholder} param={param} />
      </div>
      <div className="flex shrink-0 items-center gap-3 font-mono text-[10.5px] text-subtle">
        <span className="tabular">
          {products.length} analysed product{products.length === 1 ? "" : "s"}
        </span>
        {value ? (
          <Link href={`/products/${value}`} className="inline-flex items-center gap-0.5 text-core hover:underline">
            Product page <ArrowUpRight className="size-3" aria-hidden />
          </Link>
        ) : null}
      </div>
    </div>
  );
}
