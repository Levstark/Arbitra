import Link from "next/link";
export function ResearchActions({ url, productId }: { url: string; productId?: string | null }) {
  return <div className="flex flex-wrap gap-3 text-sm">
    <Link className="inline-flex min-h-11 items-center text-core underline" href={`/companion?url=${encodeURIComponent(url)}${productId ? `&product=${productId}` : ""}`}>Capture source product</Link>
    <Link className="inline-flex min-h-11 items-center text-core underline" href={`/analyse?url=${encodeURIComponent(url)}&details=1`}>Add details manually</Link>
    <Link className="inline-flex min-h-11 items-center text-core underline" href="/data">Import product data</Link>
    {productId ? <Link className="inline-flex min-h-11 items-center text-core underline" href={`/products/${productId}`}>Return to analysis</Link> : null}
  </div>;
}
