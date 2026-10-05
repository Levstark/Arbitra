import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { extractCapture } from "@/lib/companion/adapters";
import { browserCaptureSchema } from "@/lib/companion/contract";
import { applyEdits, buildPayload, parseEdit, parseTrendValues } from "@/lib/companion/payload";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("extension permissions model", () => {
  const manifest = JSON.parse(read("extension/manifest.json"));

  it("is a Manifest V3 extension with only activeTab, scripting and storage", () => {
    expect(manifest.manifest_version).toBe(3);
    expect([...manifest.permissions].sort()).toEqual(["activeTab", "scripting", "storage"]);
  });

  it("can only talk to the local Arbitra app by default (other origins are asked for at runtime)", () => {
    expect(manifest.host_permissions).toEqual(["http://localhost:3000/*", "http://127.0.0.1:3000/*"]);
    expect(JSON.stringify(manifest)).not.toContain("<all_urls>");
  });

  it("never runs in the background or on page load", () => {
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.background).toBeUndefined();
    for (const p of ["tabs", "cookies", "history", "webRequest", "webNavigation", "downloads", "clipboardRead", "bookmarks", "management", "debugger"]) expect(manifest.permissions).not.toContain(p);
    expect(manifest.content_security_policy.extension_pages).toContain("script-src 'self'");
  });

  it("the injected page script can't send anything by itself", () => {
    const js = read("extension/build/capture.js");
    for (const api of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "chrome.", "document.cookie", "localStorage"]) expect(js, api).not.toContain(api);
    // never reads form fields (passwords, search boxes, hidden session inputs)
    for (const form of ["HTMLInputElement", 'querySelector("input', "querySelectorAll(\"input", ".elements[", "FormData"]) expect(js, form).not.toContain(form);
    expect(js).toContain("INPUT|TEXTAREA|SELECT"); // textOf skips form controls
  });

  it("the committed extension build matches its source", () => {
    expect(() => execFileSync(process.execPath, ["scripts/build-companion.mjs", "--check"], { cwd: ROOT, stdio: "pipe" })).not.toThrow();
  });

  it("the popup only calls the Arbitra capture/session endpoints and never sends cookies", () => {
    const js = read("extension/build/popup.js");
    expect(js).toContain('credentials: "omit"');
    expect(js).toContain("/api/companion/capture");
    expect(js).toContain("/api/companion/session");
    expect(js.match(/\/api\/[a-z/-]+/g)?.filter((p) => !p.startsWith("/api/companion/")) ?? []).toEqual([]);
  });
});

describe("review-and-edit payload", () => {
  const NOW = new Date();
  const draft = () => {
    const r = extractCapture(parseHTML(read("tests/fixtures/companion/amazon-product.html")).document as unknown as Document, "https://www.amazon.co.uk/dp/B0PETLIB01", { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    return r.draft;
  };

  it("edited fields become USER SUPPLIED; cleared fields are removed and listed as missing", () => {
    const d = applyEdits(draft(), { "product.price": "£22.50", "product.seller": "", "product.brand": "Petlibro Official" });
    expect(d.product?.price).toBe(22.5);
    expect(d.fieldOrigins["product.price"]).toBe("user_supplied");
    expect(d.product?.seller).toBeUndefined();
    expect(d.fieldOrigins["product.seller"]).toBeUndefined();
    const p = buildPayload(d, { addToWatchlist: true });
    expect(p.unavailable).toContain("product.seller");
    expect(p.options).toMatchObject({ addToWatchlist: true, createProduct: true });
    const parsed = browserCaptureSchema.parse(p);
    expect(parsed.product?.brand).toBe("Petlibro Official");
  });

  it("numeric edits are parsed strictly (no guessing)", () => {
    expect(parseEdit("product.price", "1,299.99")).toBe(1299.99);
    expect(parseEdit("product.price", "12,99")).toBe(12.99);
    expect(parseEdit("product.reviewCount", "1,234")).toBe(1234);
    expect(parseEdit("product.price", "about ten")).toBeNull();
    expect(parseEdit("product.price", "-4")).toBeNull();
    expect(parseEdit("product.title", "  Fountain ")).toBe("Fountain");
  });

  it("parses pasted Google Trends rows", () => {
    expect(parseTrendValues("Week,cat fountain: (United Kingdom)\n2026-01-04,35\n2026-01-11,<1\n2026-01\t40\nnonsense")).toEqual([
      { date: "2026-01-04", value: 35 },
      { date: "2026-01-11", value: null },
      { date: "2026-01-01", value: 40 },
    ]);
  });
});
