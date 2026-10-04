import { createHash, createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { burstLimit } from "@/lib/security/rate-limit";
import { TtlCache } from "../http";
import { ProviderError } from "../types";
import { EbayClient } from "./client";
import type { EbayCredentials } from "./oauth";

/**
 * eBay Marketplace Account Deletion notifications — protocol pieces.
 * https://developer.ebay.com/marketplace-account-deletion
 *
 * 1. Endpoint validation (GET ?challenge_code=…): reply 200, Content-Type application/json,
 *    {"challengeResponse": sha256_hex(challengeCode + verificationToken + endpoint)} — in that order.
 * 2. Notifications (POST): verify the X-EBAY-SIGNATURE header before acting.
 *    The header is Base64 JSON {alg, kid, signature, digest}. Fetch the public key for `kid` from the
 *    Notification API (GET /commerce/notification/v1/public_key/{kid}, application token), cache it
 *    for an hour, then verify the ECDSA (SHA1) signature over the notification payload — the same
 *    steps as eBay's official event-notification SDKs. Failed verification → HTTP 412.
 * 3. Acknowledge with 200/201/202/204; eBay re-sends anything unacknowledged.
 */

export const ACCOUNT_DELETION_TOPIC = "MARKETPLACE_ACCOUNT_DELETION";

export function computeChallengeResponse(challengeCode: string, verificationToken: string, endpoint: string): string {
  return createHash("sha256").update(challengeCode).update(verificationToken).update(endpoint).digest("hex");
}

export interface EbaySignatureHeader {
  alg: string;
  kid: string;
  signature: string;
  digest: string;
}

/** Decode the Base64 JSON X-EBAY-SIGNATURE header. Returns null when it's missing or malformed. */
export function parseSignatureHeader(header: string | null | undefined): EbaySignatureHeader | null {
  if (!header || header.length > 4096) return null;
  try {
    const json = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Partial<EbaySignatureHeader>;
    if (typeof json.kid !== "string" || typeof json.signature !== "string") return null;
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(json.kid)) return null;
    return { alg: String(json.alg ?? "ECDSA"), kid: json.kid, signature: json.signature, digest: String(json.digest ?? "SHA1") };
  } catch {
    return null;
  }
}

/** eBay returns the PEM on one line ("-----BEGIN PUBLIC KEY-----MFkw…-----END PUBLIC KEY-----"); Node needs line breaks. */
export function formatPublicKey(key: string): string {
  const body = key
    .replace(/-----BEGIN PUBLIC KEY-----/, "")
    .replace(/-----END PUBLIC KEY-----/, "")
    .replace(/\s+/g, "");
  return `-----BEGIN PUBLIC KEY-----\n${(body.match(/.{1,64}/g) ?? []).join("\n")}\n-----END PUBLIC KEY-----\n`;
}

export interface NotificationPublicKey {
  key: string;
  algorithm?: string;
  digest?: string;
}

/**
 * Verify the signature over the request body. eBay's SDKs verify JSON.stringify(parsedBody); we try the
 * raw body first and fall back to that canonical form, so whitespace differences can't cause false rejects.
 */
export function verifyEbaySignature(rawBody: string, sig: EbaySignatureHeader, publicKey: NotificationPublicKey): boolean {
  const digestName = (publicKey.digest ?? sig.digest ?? "SHA1").toUpperCase().replace("-", "");
  const digest = digestName === "SHA256" ? "sha256" : digestName === "SHA1" ? "sha1" : null;
  if (!digest) return false;
  if ((publicKey.algorithm ?? sig.alg).toUpperCase() !== "ECDSA") return false;
  let keyObj;
  try {
    keyObj = createPublicKey(formatPublicKey(publicKey.key));
  } catch {
    return false;
  }
  const signature = Buffer.from(sig.signature, "base64");
  const candidates = [rawBody];
  try {
    const canonical = JSON.stringify(JSON.parse(rawBody));
    if (canonical !== rawBody) candidates.push(canonical);
  } catch {
    // not JSON — only the raw form can be checked
  }
  return candidates.some((data) => {
    try {
      return verify(digest, Buffer.from(data, "utf8"), keyObj, signature);
    } catch {
      return false;
    }
  });
}

export const accountDeletionNotificationSchema = z.object({
  metadata: z.object({
    topic: z.string(),
    schemaVersion: z.string().optional(),
    deprecated: z.boolean().optional(),
  }),
  notification: z.object({
    notificationId: z.string().min(1).max(200),
    eventDate: z.string().optional(),
    publishDate: z.string().optional(),
    publishAttemptCount: z.number().optional(),
    data: z.object({
      username: z.string().max(200).optional(),
      userId: z.string().max(200).optional(),
      eiasToken: z.string().max(1000).optional(),
    }),
  }),
});

export type AccountDeletionNotification = z.infer<typeof accountDeletionNotificationSchema>;

const keyCache = new TtlCache<NotificationPublicKey | null>(60 * 60_000, 200);

/**
 * Public key for a notification signature (cached for an hour as eBay recommends; unknown key ids are
 * cached for 10 minutes and new key lookups are rate-limited, so forged headers can't burn API calls).
 */
export async function getNotificationPublicKey(kid: string, creds: EbayCredentials, client?: EbayClient): Promise<NotificationPublicKey | null> {
  const cacheKey = `${creds.environment}:${kid}`;
  const hit = keyCache.get(cacheKey);
  if (hit !== undefined) return hit;
  if (!burstLimit(`ebay-notification-key:${creds.environment}`, 20, 20 / 3600)) {
    throw new ProviderError("RATE_LIMITED", "Too many unknown notification key ids — slowing down public-key lookups.", "ebay");
  }
  const c = client ?? new EbayClient({ credentials: creds, marketplace: "EBAY_GB" });
  try {
    const key = await c.get<NotificationPublicKey>(`/commerce/notification/v1/public_key/${encodeURIComponent(kid)}`, undefined, {
      service: "eBay Notification API",
      marketplaceHeaders: false,
    });
    if (!key?.key) throw new ProviderError("BAD_RESPONSE", "eBay returned an empty public key.", "ebay");
    keyCache.set(cacheKey, key);
    return key;
  } catch (err) {
    if (err instanceof ProviderError && err.code === "NOT_FOUND") {
      keyCache.set(cacheKey, null, 10 * 60_000);
      return null;
    }
    throw err;
  }
}

/** Test helper. */
export function resetNotificationKeyCache() {
  keyCache.clear();
}
