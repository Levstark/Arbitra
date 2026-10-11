import "server-only";
import https from "node:https";
import { readFileSync } from "node:fs";
import { AppError, type AppErrorCode } from "@/lib/api/errors";
import { encodeNotePath } from "./paths";

export class ObsidianError extends AppError {
  constructor(code: AppErrorCode = "PROVIDER_UNAVAILABLE", message = "Obsidian is OFFLINE or unavailable. Your other Arbitra tools remain available.") { super(code, message); this.name = "ObsidianError"; }
}
export interface VaultConfig { url: string; key: string; vaultName: string; caPath?: string; timeoutMs?: number }
export function configuredVault(): VaultConfig | null {
  const { OBSIDIAN_API_URL: url, OBSIDIAN_API_KEY: key, OBSIDIAN_VAULT_NAME: vaultName, OBSIDIAN_CA_CERT_PATH: caPath } = process.env;
  return url && key && vaultName ? { url, key, vaultName, caPath } : null;
}
export function localVaultUrl(raw: string): URL {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !["127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url;
  } catch { throw new ObsidianError("PROVIDER_NOT_CONFIGURED", "Obsidian requires a local HTTPS loopback address and its trusted certificate."); }
}
/** A dedicated HTTPS connection; redirects and non-loopback destinations are never followed. */
export class ObsidianClient {
  constructor(private config: VaultConfig) {}
  async request(method: string, endpoint: string, body?: string, contentType = "text/markdown"): Promise<string> {
    const url = localVaultUrl(this.config.url);
    let ca: string | undefined;
    try { ca = this.config.caPath ? readFileSync(this.config.caPath, "utf8") : undefined; } catch { throw new ObsidianError(); }
    return new Promise((resolve, reject) => {
      let data = ""; let size = 0;
      const req = https.request(url, { method, path: endpoint, ca, rejectUnauthorized: true, agent: false, headers: { Authorization: `Bearer ${this.config.key}`, Accept: "text/markdown", "Content-Type": contentType, ...(body === undefined ? {} : { "Content-Length": Buffer.byteLength(body) }) } }, res => {
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => { size += Buffer.byteLength(chunk); if (size > 1_000_000) req.destroy(new ObsidianError()); else data += chunk; });
        res.on("error", () => reject(new ObsidianError()));
        res.on("end", () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) resolve(data);
          else if (res.statusCode === 404) reject(new ObsidianError("NOT_FOUND", "This Obsidian note has not been synced yet."));
          else if ([409, 412].includes(res.statusCode ?? 0)) reject(new ObsidianError("CONFLICT", "The note changed during sync. Review it and try again."));
          else reject(new ObsidianError());
        });
      });
      const timer = setTimeout(() => req.destroy(new ObsidianError()), this.config.timeoutMs ?? 4000);
      req.on("close", () => clearTimeout(timer));
      req.on("error", () => reject(new ObsidianError()));
      req.end(body);
    });
  }
  async health() {
    const raw = await this.request("GET", "/");
    try { if (JSON.parse(raw).authenticated !== true) throw new Error(); } catch { throw new ObsidianError("PROVIDER_AUTH", "Obsidian could not authenticate. Check the private server configuration."); }
  }
  private endpoint(path: string) { try { return `/vault/${encodeNotePath(path)}`; } catch { throw new ObsidianError("VALIDATION", "Invalid Obsidian note path."); } }
  read(path: string) { return this.request("GET", this.endpoint(path)); }
  create(path: string, content: string) { return this.request("PUT", this.endpoint(path), content); }
  updateManaged(path: string, content: string, version: string) {
    return this.request("PATCH", this.endpoint(path), JSON.stringify({ targetType: "heading", target: ["Arbitra Managed Data"], operation: "replace", scope: "content", content, ifMatch: version }), "application/vnd.olrapi.patch-instruction+json");
  }
  async search(query: string): Promise<string[]> {
    const raw = await this.request("POST", `/search/simple/?query=${encodeURIComponent(query.slice(0, 200))}&contextLength=0`);
    try { const rows: unknown = JSON.parse(raw); if (!Array.isArray(rows)) throw new Error(); return rows.flatMap(row => row && typeof row.filename === "string" ? [row.filename] : []).slice(0, 500); } catch { throw new ObsidianError(); }
  }
}
export function vaultClient() { const config = configuredVault(); if (!config) throw new ObsidianError("PROVIDER_NOT_CONFIGURED", "Obsidian is NOT CONFIGURED. Other Arbitra tools remain available."); return new ObsidianClient(config); }
/** Defence in depth: never return configured secret strings from note text either. */
export function redactVaultText(text: string): string {
  for (const [key, value] of Object.entries(process.env)) if (/(?:KEY|SECRET|TOKEN|PASSWORD)/i.test(key) && value && value.length >= 8) text = text.replaceAll(value, "[REDACTED]");
  return text;
}
