import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "extension/build/**", "next-env.d.ts", ".data/**", "drizzle/**"]),
  {
    rules: {
      "@next/next/no-img-element": "off", // marketplace images come from many hosts; we use plain <img>
    },
  },
]);
