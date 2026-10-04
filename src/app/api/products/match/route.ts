import { apiRoute, readJson } from "@/lib/api/handler";
import { matchProducts } from "@/lib/domain/matcher";
import { matchSchema } from "@/lib/validation/schemas";

/** POST /api/products/match — score candidate titles/identifiers against a source product (no API calls). */
export const POST = apiRoute(async ({ req }) => {
  const input = matchSchema.parse(await readJson(req));
  const results = input.candidates
    .map((c, i) => {
      const m = matchProducts(input.source, { title: c.title, brand: c.brand, mpn: c.mpn, gtin: c.gtin, condition: c.condition });
      return { id: c.id ?? String(i), title: c.title, score: m.score, band: m.band, label: m.label, matched: m.matched, differences: m.differences, signals: m.signals };
    })
    .sort((a, b) => b.score - a.score);
  return { results };
});
