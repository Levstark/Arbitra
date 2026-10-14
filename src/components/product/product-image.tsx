"use client";

import { useEffect, useRef, useState } from "react";
import { Package } from "lucide-react";

/** A product image that falls back to a neutral placeholder when the image can't load (never spills alt text). */
export function ProductImage({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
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
  return <img ref={ref} src={src} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`${className ?? "size-full rounded-lg bg-muted object-contain"} overflow-hidden text-[0px]`} />;
}
