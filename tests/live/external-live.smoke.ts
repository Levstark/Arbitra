import { describe, expect, it } from "vitest";
import { isConfigured } from "@/lib/external/config";
import { runConnector } from "@/lib/external/connector";
import { searchCompanies } from "@/lib/external/connectors/companies-house";
import { validateObservation } from "@/lib/external/contract";
import { CONNECTORS } from "@/lib/external/registry";
import { EXTERNAL_PROVIDERS, type LiveConnectorId } from "@/lib/external/types";

/**
 * Safe live smoke test: one small, read-only request per configured provider. Prints the provider,
 * status, observation count and metric names — never a key, never a raw response.
 */
const now = new Date();
const SAMPLES: Record<LiveConnectorId, Record<string, unknown>> = {
  youtube: { query: "pet water fountain", region: "GB", days: 30 },
  gdelt: { query: "supply chain shipping", days: 3, sourceCountry: null },
  fx: { base: "EUR", quote: "GBP" },
  open_food_facts: { barcode: "3017620422003" },
  companies_house: { companyNumber: "00445790" },
};
const line = (s: string) => process.stdout.write(`${s}\n`);

describe("External Intelligence — live smoke (configured providers only)", () => {
  for (const id of Object.keys(SAMPLES) as LiveConnectorId[]) {
    const configured = isConfigured(id);
    it.skipIf(!configured)(`${EXTERNAL_PROVIDERS[id].label}`, async () => {
      try {
        const r = await runConnector(CONNECTORS[id], SAMPLES[id], { now, noCache: true });
        for (const o of r.observations) expect(validateObservation(o).ok).toBe(true);
        line(`LIVE ${id}: OK · ${r.observations.length} observation(s) · ${r.observations.map((o) => `${o.metric}=${o.rawValue === null ? "unavailable" : typeof o.rawValue === "number" ? o.rawValue : "text"}`).join(", ")}${r.warnings.length ? ` · warnings: ${r.warnings.length}` : ""}`);
        if (id === "companies_house") line(`LIVE companies_house search: ${(await searchCompanies("tesco", { now })).length} hit(s)`);
      } catch (err) {
        const e = err as { code?: string; message?: string };
        line(`LIVE ${id}: ${e.code ?? "ERROR"} · ${e.message ?? ""}`);
        // a provider being down or rate-limited is a valid, reported outcome — not a crash
        expect(["RATE_LIMITED", "UNAVAILABLE", "TIMEOUT"]).toContain(e.code);
      }
    });
    if (!configured) line(`LIVE ${id}: NOT CONFIGURED — skipped`);
  }
});
