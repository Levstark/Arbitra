"use client";

import { useEffect, useRef, useState } from "react";
import { Package } from "lucide-react";
import { sizedImageUrl } from "@/lib/images";

/**
 * A product image that falls back to a neutral placeholder when the image can't load (never spills
 * alt text). Marketplace images are requested at the size they are shown (2x for sharp screens)
 * and load lazily unless `priority` (the first-viewport picture).
 */
export function ProductImage({ src: original, alt, className, size = 96, priority = false }: { src: string | null; alt: string; className?: string; size?: number; priority?: boolean }) {
  const src = sizedImageUrl(original, size * 2);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  // an image that failed before hydration never fires onError in React — check it once mounted
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);
  if (!src || failed) {
    return (
      <div className={`${className ?? "size-full rounded-lg"} flex items-center justify-center bg-muted`} role={alt ? "img" : undefined} aria-label={alt || undefined}>
        <Package className="size-8 text-muted-foreground" aria-hidden />
      </div>
    );
  }
  return <img ref={ref} src={src} alt={alt} width={size} height={size} loading={priority ? "eager" : "lazy"} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`${className ?? "size-full rounded-lg bg-muted object-contain"} overflow-hidden text-[0px]`} />;
}
