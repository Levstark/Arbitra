import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * OPTIONAL live smoke tests for External Intelligence (`npm run test:live-external`). Not part of
 * `npm test` (which only uses mocked providers). Only providers that are configured on this machine
 * are called — keyless ones (GDELT, Frankfurter, Open Food Facts) always, keyed ones only when their
 * key is set. Output shows statuses and counts only — never a credential.
 */
export default defineConfig({
  resolve: { alias: { "@": r("./src"), "server-only": r("./tests/server-only-stub.ts") } },
  test: { include: ["tests/live/**/*.smoke.ts"], environment: "node", testTimeout: 60_000, fileParallelism: false },
});
