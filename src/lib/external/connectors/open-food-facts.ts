import "server-only";
import { z } from "zod";
import { safeSourceUrl } from "../contract";
import { checkFromError, clampConfidence, toNumber, toText, type ExternalConnector } from "../connector";
import { ExternalError, externalRequest, type ExternalRequest } from "../http";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LIMITS, type ExternalObservation } from "../types";

/**
 * Open Food Facts — OPTIONAL food / drink barcode lookup (community open data). Name, brand,
 * categories, ingredients, nutrition per 100 g, packaging, quantity and the front image when
 * the community has added them. Labelled THIRD-PARTY community data; missing fields stay
 * missing (never filled in). Read-only; Arbitra identifies itself with a User-Agent as the
 * project asks.
 */

const API = "https://world.openfoodfacts.org/api/v2/product";
const PUBLIC = "https://world.openfoodfacts.org/product";
const META = EXTERNAL_PROVIDERS.open_food_facts;
const FIELDS = ["code", "product_name", "brands", "categories", "ingredients_text", "nutriments", "packaging", "quantity", "image_front_url", "nutriscore_grade", "last_modified_t"];
const NUTRIENTS = ["energy-kcal_100g", "fat_100g", "saturated-fat_100g", "carbohydrates_100g", "sugars_100g", "proteins_100g", "salt_100g", "fiber_100g"] as const;

/** GTIN-8 / 12 / 13 / 14 with a valid check digit. */
export function validGtin(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((a, d, i) => a + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export const offInput = z.object({
  barcode: z
    .string()
    .trim()
    .transform((s) => s.replace(/\s+/g, ""))
    .refine(validGtin, "That isn't a valid barcode (EAN / UPC with check digit)"),
});
export type OffInput = z.infer<typeof offInput>;

/** Pure: product response → one product-reference observation (or null when not found). */
export function normaliseOff(input: OffInput, body: unknown, now: Date): ExternalObservation | null {
  const b = body as { status?: unknown; product?: Record<string, unknown> } | null;
  if (!b || typeof b !== "object") throw new Error("not JSON");
  if (b.status === 0 || !b.product) return null;
  const p = b.product;
  const name = toText(p.product_name, 200);
  const brand = toText(p.brands, 160);
  const categories = toText(p.categories, 400);
  const ingredients = toText(p.ingredients_text, 1200);
  const packaging = toText(p.packaging, 300);
  const quantity = toText(p.quantity, 60);
  const image = safeSourceUrl(toText(p.image_front_url, 500));
  const nutri = (p.nutriments ?? {}) as Record<string, unknown>;
  const nutrition = Object.fromEntries(NUTRIENTS.map((k) => [k, toNumber(nutri[k])]).filter(([, v]) => v !== null));
  const score = toText(p.nutriscore_grade, 4);
  const modified = toNumber(p.last_modified_t);
  const fields: Record<string, unknown> = { name, brand, categories, ingredients, nutrition: Object.keys(nutrition).length ? nutrition : null, packaging, quantity, image, nutriscore: score };
  const missing = Object.entries(fields)
    .filter(([, v]) => v === null)
    .map(([k]) => k);
  const present = Object.keys(fields).length - missing.length;
  return {
    provider: "open_food_facts",
    sourceType: META.sourceType,
    signalClass: "product_reference",
    sourceUrl: safeSourceUrl(`${PUBLIC}/${input.barcode}`),
    sourceId: input.barcode,
    capturedAt: now.toISOString(),
    observedAt: modified ? new Date(modified * 1000).toISOString() : null,
    query: input.barcode,
    region: null,
    metric: "product_record",
    metricLabel: "Open Food Facts product record",
    rawValue: name,
    unit: null,
    interpretation: `${name ? `“${name}”` : "A product"}${brand ? ` by ${brand}` : ""} is in Open Food Facts for barcode ${input.barcode}, with ${present} of ${Object.keys(fields).length} fields filled${missing.length ? ` (missing: ${missing.join(", ")})` : ""}. ${SIGNAL_CLASS_LIMITS.product_reference}`,
    provenance: META.provenance,
    provenanceLabel: META.provenanceLabel,
    confidence: clampConfidence(0.3 + 0.5 * (present / Object.keys(fields).length)),
    missingFields: missing,
    origin: "observed",
    details: { barcode: input.barcode, ...fields, license: "Open Database License (ODbL)" },
  };
}

const req = (url: string): ExternalRequest => ({ provider: "open_food_facts", service: "Open Food Facts", url, headers: { "User-Agent": "Arbitra/1.0 (private product research app)" }, timeoutMs: 8_000, retries: 1, rateLimitWindowS: 120 });

export const openFoodFactsConnector: ExternalConnector<OffInput> = {
  id: "open_food_facts",
  service: "Open Food Facts",
  input: offInput as unknown as z.ZodType<OffInput>,
  cacheParams: (i) => ({ barcode: i.barcode }),
  async check(ctx) {
    try {
      await externalRequest(req(`${API}/737628064502.json?fields=code`), ctx.deps);
      return { status: "CONNECTED", detail: "Open Food Facts answered (no key needed).", code: null };
    } catch (err) {
      // a "no such product" answer still proves the service is reachable
      if (err instanceof ExternalError && err.code === "NOT_FOUND") return { status: "CONNECTED", detail: "Open Food Facts answered (no key needed).", code: null };
      return checkFromError(err, "Open Food Facts");
    }
  },
  async fetch(input, ctx) {
    let res;
    try {
      res = await externalRequest(req(`${API}/${input.barcode}.json?fields=${FIELDS.join(",")}`), ctx.deps);
    } catch (err) {
      if (err instanceof ExternalError && err.code === "NOT_FOUND") return { observations: [], warnings: [`Open Food Facts has no product for barcode ${input.barcode}.`] };
      throw err;
    }
    let obs: ExternalObservation | null;
    try {
      obs = normaliseOff(input, res.data, ctx.now);
    } catch {
      throw new ExternalError("BAD_RESPONSE", "Open Food Facts returned a response Arbitra couldn't read.", "open_food_facts");
    }
    return obs ? { observations: [obs], warnings: [] } : { observations: [], warnings: [`Open Food Facts has no product for barcode ${input.barcode}.`] };
  },
};
