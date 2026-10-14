import Link from "next/link";

/** Ways to fill a research gap. `onProductPage` hides the link back to the page you're already on. */
export function ResearchActions({ url, productId, onProductPage = false }: { url: string; productId?: string | null; onProductPage?: boolean }) {
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
    <Link className="inline-flex min-h-11 items-center text-core underline" href={`/companion?url=${encodeURIComponent(url)}${productId ? `&product=${productId}` : ""}`}>Capture source product</Link>
    <Link className="inline-flex min-h-11 items-center text-core underline" href={`/analyse?url=${encodeURIComponent(url)}&details=1`}>Add details manually</Link>
    <Link className="inline-flex min-h-11 items-center text-core underline" href="/data">Import product data</Link>
    {productId && !onProductPage ? <Link className="inline-flex min-h-11 items-center text-core underline" href={`/products/${productId}`}>Return to analysis</Link> : null}
  </div>;
}
