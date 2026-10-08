import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: { "@": r("./src"), "server-only": r("./tests/server-only-stub.ts") } },
  test: { env: { DATA_MODE: "demo", ALLOW_DEMO_DATA: "true" }, include: ["tests/**/*.test.ts"], environment: "node" },
});
