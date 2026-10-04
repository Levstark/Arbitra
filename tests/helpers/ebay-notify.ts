import { generateKeyPairSync, sign } from "node:crypto";

/** A notification payload exactly as eBay documents it (synthetic values). */
export const samplePayload = (over: { username?: string; userId?: string; id?: string } = {}) => ({
  metadata: { topic: "MARKETPLACE_ACCOUNT_DELETION", schemaVersion: "1.0", deprecated: false },
  notification: {
    notificationId: over.id ?? "49feeaeb-4982-42d9-a377-9645b8479411_33f7e043-fed8-442b-9d44-791923bd9a6d",
    eventDate: "2026-10-05T09:43:59.462Z",
    publishDate: "2026-10-05T09:43:59.679Z",
    publishAttemptCount: 1,
    data: { username: over.username ?? "clockhub_uk", userId: over.userId ?? "u1TestSellerIdClockhub", eiasToken: "nY+sHZ2PrBmdj6wVnY+sEZ2PrA2dj6wFk4GlCZaGpQ+seQ==" },
  },
});

/** Sign like eBay: ECDSA + SHA1 over the JSON payload, header = base64(JSON{alg,kid,signature,digest}). */
export function ebaySign(body: string, privateKey: Parameters<typeof sign>[2], kid = "99345e3d-7d2e-4a1b-a4b9-6d63f0b5d2c8") {
  const signature = sign("sha1", Buffer.from(body), privateKey).toString("base64");
  return Buffer.from(JSON.stringify({ alg: "ECDSA", kid, signature, digest: "SHA1" })).toString("base64");
}

export function testKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  // eBay's getPublicKey returns the PEM on a single line
  const oneLine = publicKey.export({ type: "spki", format: "pem" }).toString().replace(/\n/g, "");
  return { privateKey, publicKeyResponse: { algorithm: "ECDSA", digest: "SHA1", key: oneLine } };
}

