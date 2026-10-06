import os from "node:os";

/**
 * Development-only: which extra hostnames may load the `next dev` server's internal assets
 * (`/_next/*`, the HMR websocket). Next.js 16 blocks every origin except localhost by default,
 * so opening the dev server from a phone at the Mac's LAN address (http://192.168.x.y:3000)
 * rendered the HTML but never hydrated — buttons and the sign-in form did nothing.
 *
 * Kept deliberately tight: only THIS machine's own private-network IPv4 addresses, its own
 * `.local` (Bonjour) hostname, and anything listed in DEV_ALLOWED_ORIGINS. No wildcards, no
 * public addresses. It has no effect on `next start` / production, and doesn't touch auth,
 * cookies or RLS.
 */

type Iface = { address: string; family: string | number; internal: boolean };

/** RFC 1918 private IPv4 ranges: 10/8, 172.16/12, 192.168/16. */
export function isPrivateIPv4(address: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** A bare hostname (no scheme, port or path), as `allowedDevOrigins` expects. */
function cleanHost(value: string): string | null {
  const h = value.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/:].*$/, "");
  return /^[a-z0-9.-]+$/.test(h) && h !== "" ? h : null;
}

export function lanDevOrigins(
  interfaces: Record<string, Iface[] | undefined> = os.networkInterfaces(),
  hostname: string = os.hostname(),
  extra: string | undefined = process.env.DEV_ALLOWED_ORIGINS,
): string[] {
  const out = new Set<string>();
  for (const list of Object.values(interfaces)) {
    for (const a of list ?? []) {
      const v4 = a.family === "IPv4" || a.family === 4;
      if (v4 && !a.internal && isPrivateIPv4(a.address)) out.add(a.address);
    }
  }
  const host = cleanHost(hostname);
  if (host && host !== "localhost") out.add(host.endsWith(".local") ? host : `${host}.local`);
  for (const item of (extra ?? "").split(",")) {
    const h = cleanHost(item);
    if (h) out.add(h);
  }
  return [...out];
}
