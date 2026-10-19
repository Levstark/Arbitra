import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: { "@": r("./src"), "server-only": r("./tests/server-only-stub.ts") } },
  // hookTimeout: each DB suite migrates a fresh in-memory PGlite in beforeAll; with every worker busy on a
  // laptop that takes longer than vitest's 10s default, which failed whole suites without a real defect.
  // testTimeout: DB-backed tests (several PGlite writes plus a case recompute) pass in ~1s alone but
  // exceed the 5s default when every worker shares the CPU — a slow machine, not a defect.
  test: { env: { DATA_MODE: "demo", ALLOW_DEMO_DATA: "true" }, include: ["tests/**/*.test.ts"], environment: "node", hookTimeout: 60_000, testTimeout: 30_000 },
});
