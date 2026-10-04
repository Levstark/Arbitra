import { beforeEach, describe, expect, it } from "vitest";
import { EbayClient } from "@/lib/providers/ebay/client";
import { resetEbayHealth } from "@/lib/providers/ebay/health";
import { resetEbayTokenCache } from "@/lib/providers/ebay/oauth";
import {
  accountDeletionNotificationSchema,
  computeChallengeResponse,
  formatPublicKey,
  getNotificationPublicKey,
  parseSignatureHeader,
  resetNotificationKeyCache,
  verifyEbaySignature,
} from "@/lib/providers/ebay/notifications";
import { fixture, json, mockFetch, noSleep, TOKEN_PATH } from "../helpers/ebay-mock";
import { ebaySign, samplePayload, testKeys } from "../helpers/ebay-notify";

beforeEach(() => {
  resetNotificationKeyCache();
  resetEbayTokenCache();
  resetEbayHealth();
});

describe("challenge response (endpoint validation)", () => {
  it("hashes challengeCode + verificationToken + endpoint with SHA-256 (hex), in that order", () => {
    expect(
      computeChallengeResponse("a8628072-3d33-45ee-9004-bee86830a22d", "arbitra_verification_token_0123456789_abcdef", "https://arbitra.example.com/api/ebay/account-deletion"),
    ).toBe("1c9fe4b110aeac132eaeb3f8f54ab22cf75285c7842b259914c89037862c58ff");
  });

  it("changes when the order changes (order matters)", () => {
    const a = computeChallengeResponse("code", "token_token_token_token_token_token", "https://x.example/e");
    const b = computeChallengeResponse("token_token_token_token_token_token", "code", "https://x.example/e");
    expect(a).not.toBe(b);
  });
});

describe("X-EBAY-SIGNATURE verification", () => {
  const { privateKey, publicKeyResponse } = testKeys();
  const body = JSON.stringify(samplePayload());

  it("decodes the header", () => {
    const sig = parseSignatureHeader(ebaySign(body, privateKey))!;
    expect(sig.alg).toBe("ECDSA");
    expect(sig.digest).toBe("SHA1");
    expect(sig.kid).toMatch(/^99345e3d/);
  });

  it("accepts a valid signature (one-line PEM from eBay is reformatted)", () => {
    expect(formatPublicKey(publicKeyResponse.key)).toMatch(/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----\n$/);
    expect(verifyEbaySignature(body, parseSignatureHeader(ebaySign(body, privateKey))!, publicKeyResponse)).toBe(true);
  });

  it("accepts the canonical JSON form when the body was re-formatted in transit", () => {
    const pretty = JSON.stringify(samplePayload(), null, 2);
    expect(verifyEbaySignature(pretty, parseSignatureHeader(ebaySign(body, privateKey))!, publicKeyResponse)).toBe(true);
  });

  it("rejects a tampered body, a different key, or a wrong algorithm", () => {
    const sig = parseSignatureHeader(ebaySign(body, privateKey))!;
    const tampered = body.replace("clockhub_uk", "someone_else");
    expect(verifyEbaySignature(tampered, sig, publicKeyResponse)).toBe(false);
    expect(verifyEbaySignature(body, sig, testKeys().publicKeyResponse)).toBe(false);
    expect(verifyEbaySignature(body, sig, { ...publicKeyResponse, algorithm: "RSA" })).toBe(false);
    expect(verifyEbaySignature(body, { ...sig, signature: "bm90LWEtc2lnbmF0dXJl" }, publicKeyResponse)).toBe(false);
  });

  it("rejects missing or malformed headers", () => {
    expect(parseSignatureHeader(null)).toBeNull();
    expect(parseSignatureHeader("not-base64-json")).toBeNull();
    expect(parseSignatureHeader(Buffer.from(JSON.stringify({ kid: "../../etc", signature: "x" })).toString("base64"))).toBeNull();
    expect(parseSignatureHeader(Buffer.from(JSON.stringify({ alg: "ECDSA" })).toString("base64"))).toBeNull();
  });
});

describe("notification public keys (Notification API)", () => {
  const creds = { clientId: "TestApp-PRD-0000", clientSecret: "PRD-secret-0000", environment: "production" as const };

  it("fetches with an application token and caches per key id", async () => {
    const { publicKeyResponse } = testKeys();
    const m = mockFetch({ [TOKEN_PATH]: () => json(fixture("oauth-token.json")), "GET /commerce/notification/v1/public_key/*": () => json(publicKeyResponse) });
    const client = new EbayClient({ credentials: creds, marketplace: "EBAY_GB", deps: { fetch: m.fetch, sleep: noSleep } });
    const k1 = await getNotificationPublicKey("kid-1", creds, client);
    const k2 = await getNotificationPublicKey("kid-1", creds, client);
    expect(k1).toEqual(publicKeyResponse);
    expect(k2).toEqual(publicKeyResponse);
    expect(m.count("/commerce/notification/v1/public_key/")).toBe(1);
    const call = m.calls.find((c) => c.url.pathname.includes("public_key"))!;
    expect(call.url.href).toBe("https://api.ebay.com/commerce/notification/v1/public_key/kid-1");
    expect(call.headers.authorization).toMatch(/^Bearer /);
  });

  it("returns null for an unknown key id (and remembers it)", async () => {
    const m = mockFetch({
      [TOKEN_PATH]: () => json(fixture("oauth-token.json")),
      "GET /commerce/notification/v1/public_key/*": () => json({ errors: [{ errorId: 195001, message: "The specified key id is invalid." }] }, 404),
    });
    const client = new EbayClient({ credentials: creds, marketplace: "EBAY_GB", deps: { fetch: m.fetch, sleep: noSleep } });
    expect(await getNotificationPublicKey("bogus", creds, client)).toBeNull();
    expect(await getNotificationPublicKey("bogus", creds, client)).toBeNull();
    expect(m.count("/commerce/notification/v1/public_key/")).toBe(1);
  });
});

describe("notification payload validation", () => {
  it("accepts eBay's documented shape and rejects malformed payloads", () => {
    expect(accountDeletionNotificationSchema.safeParse(samplePayload()).success).toBe(true);
    expect(accountDeletionNotificationSchema.safeParse({ metadata: {}, notification: {} }).success).toBe(false);
    const noId = samplePayload();
    (noId.notification as { notificationId?: string }).notificationId = "";
    expect(accountDeletionNotificationSchema.safeParse(noId).success).toBe(false);
  });
});
