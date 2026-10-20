import type { NextConfig } from "next";
import { lanDevOrigins } from "./src/lib/security/dev-origins";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Native/WASM database drivers must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  poweredByHeader: false,
  // `next dev` only: let this machine's own LAN address (e.g. a phone on the same Wi-Fi opening
  // http://192.168.x.y:3000) load dev assets + HMR, so pages hydrate and sign-in works there.
  allowedDevOrigins: lanDevOrigins(),
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }, { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Service-Worker-Allowed", value: "/" }] }];
  },
};

export default nextConfig;
