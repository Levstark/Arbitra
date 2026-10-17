/** Navigation hints only: never credentials, never authority to read another account's product. */
export type GuidedMarketStep = "sold" | "active";
export interface GuidedMarketContext { productId: string; step: GuidedMarketStep }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function publicSearch(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["ebay.co.uk", "www.ebay.co.uk"].includes(url.hostname) && !url.port && !url.username && !url.password && url.pathname === "/sch/i.html" ? url : null;
  } catch { return null; }
}

export function parseGuidedMarketContext(value: string): GuidedMarketContext | null {
  const url = publicSearch(value);
  if (!url) return null;
  const hash = new URLSearchParams(url.hash.slice(1));
  const productId = hash.get("arbitra_product");
  const step = hash.get("arbitra_step");
  if (!productId || !UUID.test(productId) || (step !== "sold" && step !== "active")) return null;
  const sold = [...url.searchParams].some(([key, value]) => key.toLowerCase() === "lh_sold" && value === "1");
  const completed = [...url.searchParams].some(([key, value]) => key.toLowerCase() === "lh_complete" && value === "1");
  if ((step === "sold" && !sold) || (step === "active" && (sold || completed))) return null;
  return { productId: productId.toLowerCase(), step };
}

export function attachGuidedMarketContext(value: string, productId: string, step: GuidedMarketStep): string {
  const url = publicSearch(value);
  if (!url || !UUID.test(productId)) throw new Error("Invalid public eBay research link.");
  url.hash = new URLSearchParams({ arbitra_product: productId.toLowerCase(), arbitra_step: step }).toString();
  if (!parseGuidedMarketContext(url.toString())) throw new Error("The research step does not match the eBay search filters.");
  return url.toString();
}

/**
 * eBay asks for sign-in before it shows sold results, and its sign-in redirect drops the URL
 * fragment. When a public search page's query is the one Arbitra generated for a product (the
 * caller has already matched it), the step comes from the page's own filters instead.
 */
export function inferGuidedMarketContext(value: string, productId: string): GuidedMarketContext | null {
  const url = publicSearch(value);
  if (!url || !UUID.test(productId)) return null;
  const on = (k: string) => [...url.searchParams].some(([key, v]) => key.toLowerCase() === k && v === "1");
  const step: GuidedMarketStep | null = on("lh_sold") ? "sold" : on("lh_complete") ? null : "active";
  return step ? { productId: productId.toLowerCase(), step } : null;
}

/** Explicit user navigation after sold capture. Keep product-specific filters; remove sold/completed and page/sort. */
export function guidedActiveSearchUrl(value: string, productId: string): string | null {
  const url = publicSearch(value);
  if (!url || !UUID.test(productId)) return null;
  for (const key of [...url.searchParams.keys()]) if (["lh_sold", "lh_complete", "_sop", "_pgn"].includes(key.toLowerCase())) url.searchParams.delete(key);
  return attachGuidedMarketContext(url.toString(), productId, "active");
}

/** The configured application is a connection screen, never a capture target. */
export function isArbitraPage(value: string, appUrl: string): boolean {
  try { return new URL(value).origin === new URL(appUrl).origin; } catch { return false; }
}
