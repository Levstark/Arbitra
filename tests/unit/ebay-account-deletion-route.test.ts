import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema } from "@/lib/db/client";
import { fixture, json, mockFetch, TOKEN_PATH } from "../helpers/ebay-mock";
import { ebaySign, samplePayload, testKeys } from "../helpers/ebay-notify";
import { createTestDb, seedResearch } from "../helpers/test-db";

const h = vi.hoisted(() => {
  process.env.EBAY_CLIENT_ID = "TestApp-PRD-0000";
  process.env.EBAY_CLIENT_SECRET = "PRD-secret-0000";
  process.env.EBAY_ENVIRONMENT = "production";
  process.env.EBAY_DELETION_VERIFICATION_TOKEN = "arbitra_verification_token_0123456789_abcdef";
  process.env.EBAY_DELETION_ENDPOINT_URL = "https://arbitra.example.com/api/ebay/account-deletion";
  return { db: null as unknown };
});

vi.mock("@/lib/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: async () => h.db }));

const { GET, POST } = await import("@/app/api/ebay/account-deletion/route");

const keys = testKeys();
const ebay = mockFetch({
  [TOKEN_PATH]: () => json(fixture("oauth-token.json")),
  "GET /commerce/notification/v1/public_key/*": () => json(keys.publicKeyResponse),
});
let close: () => Promise<void>;
const logs: string[] = [];

beforeAll(async () => {
  const t = await createTestDb();
  h.db = t.db;
  close = t.close;
  await seedResearch(t.db);
  vi.stubGlobal("fetch", ebay.fetch);
  for (const level of ["info", "warn", "error"] as const) console[level] = (...args: unknown[]) => void logs.push(args.map(String).join(" "));
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await close();
});

const URL_ = "https://arbitra.example.com/api/ebay/account-deletion";
const post = (body: string, signature?: string) =>
  POST(new NextRequest(URL_, { method: "POST", body, headers: { "content-type": "application/json", ...(signature ? { "x-ebay-signature": signature } : {}) } }));

describe("GET /api/ebay/account-deletion (challenge)", () => {
  it("answers eBay's challenge with the SHA-256 hash as JSON", async () => {
    const res = await GET(new NextRequest(`${URL_}?challenge_code=a8628072-3d33-45ee-9004-bee86830a22d`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({ challengeResponse: "1c9fe4b110aeac132eaeb3f8f54ab22cf75285c7842b259914c89037862c58ff" });
  });

  it("rejects a request without challenge_code", async () => {
    expect((await GET(new NextRequest(URL_))).status).toBe(400);
  });
});

describe("POST /api/ebay/account-deletion (notification)", () => {
  const body = JSON.stringify(samplePayload({ username: "clockhub_uk", userId: "u1TestSellerIdClockhub" }));

  it("412 without a signature header", async () => {
    expect((await post(body)).status).toBe(412);
  });

  it("412 when the signature doesn't verify (forged or tampered)", async () => {
    const forged = ebaySign(body, testKeys().privateKey);
    expect((await post(body, forged)).status).toBe(412);
    const tampered = body.replace("clockhub_uk", "homestyle-outlet");
    expect((await post(tampered, ebaySign(body, keys.privateKey))).status).toBe(412);
  });

  it("204 for a valid notification, and the seller's data is gone", async () => {
    const res = await post(body, ebaySign(body, keys.privateKey));
    expect(res.status).toBe(204);
    const db = h.db as Awaited<ReturnType<typeof createTestDb>>["db"];
    expect((await db.select().from(schema.sellers)).map((s) => s.sellerId)).not.toContain("clockhub_uk");
    expect((await db.select().from(schema.ebayAccountDeletions))[0].status).toBe("processed");
  });

  it("204 again when eBay re-sends the same notification (idempotent)", async () => {
    expect((await post(body, ebaySign(body, keys.privateKey))).status).toBe(204);
    const db = h.db as Awaited<ReturnType<typeof createTestDb>>["db"];
    expect(await db.select().from(schema.ebayAccountDeletions)).toHaveLength(1);
  });

  it("ignores other topics with 204, rejects malformed payloads with 400", async () => {
    const other = JSON.stringify({ ...samplePayload({ id: "n-other" }), metadata: { topic: "PRIORITY_LISTING_REVISION", schemaVersion: "1.0", deprecated: false } });
    expect((await post(other, ebaySign(other, keys.privateKey))).status).toBe(204);
    const junk = JSON.stringify({ hello: "world" });
    expect((await post(junk, ebaySign(junk, keys.privateKey))).status).toBe(400);
  });

  it("fetched eBay's public key once (cached) and never logged personal data", async () => {
    expect(ebay.count("/commerce/notification/v1/public_key/")).toBe(1);
    const logged = logs.join("\n");
    expect(logged).toContain("ebay-account-deletion");
    for (const secret of ["clockhub_uk", "u1TestSellerIdClockhub", "eiasToken", "nY+sHZ2P"]) expect(logged).not.toContain(secret);
  });
});
