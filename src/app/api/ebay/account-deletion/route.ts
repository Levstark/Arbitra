import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import {
  ACCOUNT_DELETION_TOPIC,
  accountDeletionNotificationSchema,
  computeChallengeResponse,
  getNotificationPublicKey,
  parseSignatureHeader,
  verifyEbaySignature,
} from "@/lib/providers/ebay/notifications";
import { resolveEbayCredentials } from "@/lib/providers/registry";
import { processAccountDeletion } from "@/lib/services/ebay-account-deletion-service";

/**
 * eBay Marketplace Account Deletion endpoint (public; called by eBay, not by users).
 * Register https://<your-domain>/api/ebay/account-deletion in the eBay developer portal
 * (Alerts & Notifications) with the same verification token as EBAY_DELETION_VERIFICATION_TOKEN.
 *
 *   GET  ?challenge_code=…  → 200 {"challengeResponse": sha256(code + token + endpoint)}
 *   POST notification      → verify X-EBAY-SIGNATURE → delete that user's data → 204
 *                            412 bad/unverifiable signature · 400 malformed payload · 500 retry later
 */

export const dynamic = "force-dynamic";
const MAX_BODY = 64 * 1024;

function log(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown> = {}) {
  // Never log usernames, user ids, eiasTokens or the signature/body.
  console[level](JSON.stringify({ at: new Date().toISOString(), component: "ebay-account-deletion", event, ...fields }));
}

const noStore = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("challenge_code");
  if (!code || code.length > 512) return NextResponse.json({ error: "challenge_code is required" }, { status: 400, headers: noStore });
  const e = env();
  if (!e.EBAY_DELETION_VERIFICATION_TOKEN || !e.EBAY_DELETION_ENDPOINT_URL) {
    log("error", "challenge_not_configured");
    return NextResponse.json({ error: "Account deletion endpoint is not configured" }, { status: 503, headers: noStore });
  }
  const challengeResponse = computeChallengeResponse(code, e.EBAY_DELETION_VERIFICATION_TOKEN, e.EBAY_DELETION_ENDPOINT_URL);
  log("info", "challenge_answered");
  return NextResponse.json({ challengeResponse }, { status: 200, headers: { "Content-Type": "application/json", ...noStore } });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > MAX_BODY) return new NextResponse(null, { status: 413 });

  const sig = parseSignatureHeader(req.headers.get("x-ebay-signature"));
  if (!sig) {
    log("warn", "signature_missing_or_malformed");
    return new NextResponse(null, { status: 412 });
  }

  const creds = resolveEbayCredentials();
  if (!creds) {
    // Can't verify without our eBay app credentials; a 5xx makes eBay retry later.
    log("error", "credentials_missing");
    return new NextResponse(null, { status: 500 });
  }

  let key;
  try {
    key = await getNotificationPublicKey(sig.kid, creds);
  } catch (err) {
    log("error", "public_key_lookup_failed", { reason: err instanceof Error ? err.message.slice(0, 120) : "unknown" });
    return new NextResponse(null, { status: 500 });
  }
  if (!key || !verifyEbaySignature(raw, sig, key)) {
    log("warn", "signature_invalid", { kidKnown: !!key });
    return new NextResponse(null, { status: 412 });
  }

  let parsed;
  try {
    parsed = accountDeletionNotificationSchema.safeParse(JSON.parse(raw));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) {
    log("warn", "payload_invalid");
    return new NextResponse(null, { status: 400 });
  }
  const n = parsed.data;
  if (n.metadata.topic !== ACCOUNT_DELETION_TOPIC) {
    log("info", "topic_ignored", { topic: n.metadata.topic.slice(0, 60) });
    return new NextResponse(null, { status: 204 });
  }

  try {
    const outcome = await processAccountDeletion(await getDb(), n);
    log("info", outcome.status === "duplicate" ? "duplicate_acknowledged" : "deleted", {
      notificationId: n.notification.notificationId,
      ...(outcome.result ?? {}),
    });
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    log("error", "processing_failed", { notificationId: n.notification.notificationId, reason: err instanceof Error ? err.message.slice(0, 120) : "unknown" });
    return new NextResponse(null, { status: 500 });
  }
}
