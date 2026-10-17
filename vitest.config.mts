import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: { "@": r("./src"), "server-only": r("./tests/server-only-stub.ts") } },
  // hookTimeout: each DB suite migrates a fresh in-memory PGlite in beforeAll; with every worker busy on a
  // laptop that takes longer than vitest's 10s default, which failed whole suites without a real defect.
  test: { env: { DATA_MODE: "demo", ALLOW_DEMO_DATA: "true" }, include: ["tests/**/*.test.ts"], environment: "node", hookTimeout: 60_000 },
});
