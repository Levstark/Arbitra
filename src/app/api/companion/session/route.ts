import { companionRoute } from "@/lib/api/companion-handler";
import { BROWSER_CAPTURE_VERSION } from "@/lib/companion/contract";
import { ADAPTERS } from "@/lib/companion/adapters";

/** GET /api/companion/session — lets the extension check its token ("Test connection"). Reveals only a masked email. */
export const GET = companionRoute(async ({ caller }) => {
  const [name, domain] = caller.email.split("@");
  return {
    ok: true,
    app: "Arbitra",
    via: caller.via,
    account: `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain ?? ""}`,
    contractVersion: BROWSER_CAPTURE_VERSION,
    adapters: ADAPTERS.map((a) => ({ id: a.id, label: a.label, version: a.version })),
  };
});
