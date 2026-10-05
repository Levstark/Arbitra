"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Pick one of the user's analysed products; writes `?product=<id>` to the URL. */
export function ProductPicker({ products, value, placeholder = "Choose an analysed product", param = "product" }: { products: Array<{ productId: string; title: string; isDemo?: boolean }>; value?: string | null; placeholder?: string; param?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <Select
      value={value ?? undefined}
      onValueChange={(v) => {
        const p = new URLSearchParams(search.toString());
        p.set(param, v);
        router.push(`${pathname}?${p.toString()}`);
      }}
    >
      <SelectTrigger className="w-full max-w-xl" aria-label="Product">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {products.map((p) => (
          <SelectItem key={p.productId} value={p.productId}>
            <span className="truncate">{p.title.length > 80 ? `${p.title.slice(0, 77)}…` : p.title}</span>
            {p.isDemo ? <span className="ml-2 text-[10px] text-excellent uppercase">demo</span> : null}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
