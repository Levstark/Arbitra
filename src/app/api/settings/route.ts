import { apiRoute, readJson } from "@/lib/api/handler";
import { CURRENCY_FOR_MARKETPLACE } from "@/lib/domain/settings";
import { getSettingsPageData, updateSettings } from "@/lib/services/settings-service";
import { settingsSchema } from "@/lib/validation/schemas";

export const GET = apiRoute(async ({ user }) => getSettingsPageData(user.id));

export const PUT = apiRoute(async ({ req, user }) => {
  const input = settingsSchema.parse(await readJson(req));
  await updateSettings(user.id, { ...input, currency: CURRENCY_FOR_MARKETPLACE[input.ebayMarketplace] });
  return { ok: true };
});
