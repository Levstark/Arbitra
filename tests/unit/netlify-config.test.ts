import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Checkpoint K3: the repository-based Netlify deployment. Netlify serves public/ files from its CDN
 * without next.config.ts headers, so netlify.toml must carry them; it must never carry credentials
 * or an SPA rewrite that would bypass the Next.js adapter (and the auth proxy).
 */
const toml = readFileSync("netlify.toml", "utf8");
const block = (path: string) => {
  const start = toml.indexOf(`for = "${path}"`);
  if (start < 0) return "";
  const next = toml.indexOf("[[headers]]", start);
  return toml.slice(start, next < 0 ? undefined : next);
};

describe("netlify.toml", () => {
  it("builds the real Next.js app (not a static export)", () => {
    expect(toml).toMatch(/command = "npm run build"/);
    expect(toml).toMatch(/publish = "\.next"/);
    expect(toml).not.toMatch(/^\s*to = "\/index\.html"/m);
    expect(toml).not.toMatch(/^\s*\[\[redirects\]\]/m);
  });

  it("never stores credentials", () => {
    expect(toml).not.toMatch(/DATABASE_URL\s*=|ENCRYPTION_KEY\s*=|SUPABASE[A-Z_]*\s*=|postgres(ql)?:\/\/|sb_secret_|SECRETS_SCAN_ENABLED|SECRETS_SCAN_OMIT/);
  });

  it("serves the service worker uncached and the offline page with app security headers", () => {
    expect(block("/sw.js")).toMatch(/Cache-Control = "[^"]*no-store/);
    expect(block("/sw.js")).toMatch(/Service-Worker-Allowed = "\/"/);
    for (const h of ["X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy"]) expect(block("/offline.html")).toContain(h);
  });
});
