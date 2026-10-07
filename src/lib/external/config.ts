import "server-only";
import { EXTERNAL_PROVIDERS, type ExternalProviderId } from "./types";

/**
 * External Intelligence configuration — SERVER ONLY.
 *
 * Reads credentials from the server environment on demand and never returns them to callers
 * outside the connectors. Everything that leaves this module is a boolean or a NAME. Values are
 * never logged, never sent to the browser, never stored in the database and never put in
 * NEXT_PUBLIC_* variables (a NEXT_PUBLIC_ copy of any of these keys is refused).
 */

const read = (name: string): string | null => {
  const v = process.env[name];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};

/** The value for a setting NAME, honouring documented aliases (e.g. AMAZON_PARTNER_TAG → AMAZON_ASSOCIATE_TAG). */
function settingValue(provider: ExternalProviderId, name: string): string | null {
  const direct = read(name);
  if (direct) return direct;
  for (const alias of EXTERNAL_PROVIDERS[provider].envAliases?.[name] ?? []) {
    const v = read(alias);
    if (v) return v;
  }
  return null;
}

/** True when every required setting for the provider is present. No-key providers are always configured. */
export function isConfigured(provider: ExternalProviderId): boolean {
  const keys = EXTERNAL_PROVIDERS[provider].envKeys;
  return keys.every((k) => settingValue(provider, k) !== null);
}

/** Setting names that are missing (names only). */
export function missingSettings(provider: ExternalProviderId): string[] {
  return EXTERNAL_PROVIDERS[provider].envKeys.filter((k) => settingValue(provider, k) === null);
}

/**
 * The credential a connector needs. Only the connector modules call this; the value goes
 * straight into an outgoing request header / parameter and nowhere else.
 */
export function credentialFor(provider: "youtube" | "companies_house" | "descripio"): string | null {
  const name = EXTERNAL_PROVIDERS[provider].envKeys[0];
  return name ? settingValue(provider, name) : null;
}

/** Every configured secret value (for redaction only). */
function secretValues(): string[] {
  const out = new Set<string>();
  for (const p of Object.values(EXTERNAL_PROVIDERS)) {
    for (const k of p.envKeys) {
      if (/MARKETPLACE_ID|ASSOCIATE_TAG|PARTNER_TAG|_APP_ID$/.test(k)) continue; // identifiers, not secrets
      const v = settingValue(p.id, k);
      if (v && v.length >= 6) out.add(v);
    }
  }
  return [...out];
}

/**
 * Removes credentials from any text before it is logged, stored or returned: configured secret
 * values, `key=` / `token=` style URL parameters and Authorization headers.
 */
export function redactSecrets(text: string): string {
  let out = text;
  for (const v of secretValues()) out = out.split(v).join("[redacted]");
  out = out.replace(/([?&](?:key|api_?key|apikey|token|access_?token|signature|client_?secret)=)[^&\s"']+/gi, "$1[redacted]");
  out = out.replace(/(authorization\s*[:=]\s*)(basic|bearer)\s+[A-Za-z0-9._~+/=-]+/gi, "$1$2 [redacted]");
  return out;
}

/** NEXT_PUBLIC_ variables that would leak an external credential into browser bundles. */
export function publicSecretLeaks(): string[] {
  const names = Object.values(EXTERNAL_PROVIDERS).flatMap((p) => [...p.envKeys, ...Object.values(p.envAliases ?? {}).flat()]);
  return Object.keys(process.env).filter((k) => k.startsWith("NEXT_PUBLIC_") && names.some((n) => k === `NEXT_PUBLIC_${n}` || k.includes(n)) && read(k) !== null);
}
