import { apiRoute } from "@/lib/api/handler";
import { env } from "@/lib/env";
import { ebayHealth } from "@/lib/providers/ebay/health";
import { resolveEbayCredentials, summarizeEbayHealth } from "@/lib/providers/registry";
import { getUserContext } from "@/lib/services/settings-service";

/** GET /api/providers/health — integration health for the signed-in user (never returns secrets). */
export const GET = apiRoute(async ({ user }) => {
  const ctx = await getUserContext(user.id);
  const creds = resolveEbayCredentials(ctx.connections);
  const e = env();
  const health = creds ? ebayHealth(creds.environment) : null;
  return {
    ebay: {
      configured: !!creds,
      environment: creds?.environment ?? null,
      marketplace: ctx.settings.ebayMarketplace,
      summary: health ? summarizeEbayHealth(health) : { status: "unconfigured", text: "Not configured." },
      health: health
        ? {
            status: health.status,
            lastSuccessAt: health.lastSuccessAt,
            lastErrorAt: health.lastErrorAt,
            lastError: health.lastError,
            rateLimitedUntil: health.rateLimitedUntil,
            callsToday: health.callsToday,
            tokenCached: health.token.cached,
            tokenExpiresAt: health.token.expiresAt,
            tokenRequestsToday: health.token.requestsToday,
          }
        : null,
      soldHistory: e.EBAY_MARKETPLACE_INSIGHTS_ENABLED ? "marketplace_insights" : "unavailable",
    },
    accountDeletion: {
      configured: !!(e.EBAY_DELETION_VERIFICATION_TOKEN && e.EBAY_DELETION_ENDPOINT_URL),
      endpointPath: "/api/ebay/account-deletion",
    },
  };
});
