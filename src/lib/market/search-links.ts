/**
 * Links the user opens THEMSELVES to see a product's public eBay UK results — Arbitra never
 * fetches them. The query is the product's identity (brand + model, else the leading title
 * words), so the page mostly shows this product; the identity engine still checks every row.
 */

const STOP = new Set(["with", "for", "and", "the", "of", "in", "new", "pack", "set", "uk", "-", "–", "|", "/", "&"]);

export function marketQuery(p: { title: string; brand?: string | null; model?: string | null }): string {
  const brand = p.brand?.trim() ?? "";
  const model = p.model?.trim() ?? "";
  if (brand && model) return `${brand} ${model}`.replace(/\s+/g, " ").slice(0, 80);
  const words = p.title
    .replace(/[(),:;"'“”]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  const lead = words.slice(0, model ? 4 : 6);
  if (model && !lead.some((w) => w.toLowerCase() === model.toLowerCase())) lead.push(model);
  return lead.join(" ").slice(0, 80);
}

export function ebaySearchLinks(query: string): { sold: string; active: string } {
  const q = encodeURIComponent(query).replace(/%20/g, "+");
  return {
    // sold + completed, most recently ended first, the largest page eBay offers
    sold: `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`,
    active: `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&_ipg=240`,
  };
}
