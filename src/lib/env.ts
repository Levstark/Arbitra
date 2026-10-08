import "server-only";
import { z } from "zod";

/**
 * Server-side environment. Never import this from client components — secrets
 * live here. Only NEXT_PUBLIC_* values are ever exposed to the browser.
 */

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : ["1", "true", "yes", "on"].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  APP_URL: z.string().optional(),

  // Database
  DATABASE_URL: z.string().optional(),
  PGLITE_DATA_DIR: z.string().default("./.data/pglite"),

  // Auth
  AUTH_MODE: z.enum(["local", "supabase"]).optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SESSION_SECRET: z.string().optional(),

  // Crypto for stored integration credentials
  ENCRYPTION_KEY: z.string().optional(),

  // Data mode
  DATA_MODE: z.enum(["auto", "demo", "live"]).default("live"),
  ALLOW_DEMO_DATA: bool(false),

  // eBay
  EBAY_CLIENT_ID: z.string().optional(),
  EBAY_CLIENT_SECRET: z.string().optional(),
  EBAY_ENVIRONMENT: z.enum(["production", "sandbox"]).default("production"),
  EBAY_MARKETPLACE_INSIGHTS_ENABLED: bool(false),
  /** Optional UK postcode used in X-EBAY-C-ENDUSERCTX for more accurate postage costs. */
  EBAY_DELIVERY_POSTCODE: z.string().max(12).optional(),
  /** Marketplace Account Deletion notifications (required by eBay before production keys work). */
  EBAY_DELETION_VERIFICATION_TOKEN: z
    .string()
    .regex(/^[A-Za-z0-9_-]{32,80}$/, "must be 32–80 characters: letters, digits, underscore or hyphen")
    .optional(),
  /** The exact public HTTPS URL registered with eBay, e.g. https://arbitra.example.com/api/ebay/account-deletion */
  EBAY_DELETION_ENDPOINT_URL: z.string().url().optional(),

  // Amazon
  AMAZON_CREATORS_CREDENTIAL_ID: z.string().optional(),
  AMAZON_CREATORS_CREDENTIAL_SECRET: z.string().optional(),
  AMAZON_CREATORS_CREDENTIAL_VERSION: z.string().default("3.2"),
  AMAZON_ASSOCIATE_TAG: z.string().optional(),
  KEEPA_API_KEY: z.string().optional(),

  // Jobs
  JOB_RUNNER: z.enum(["inline", "inngest"]).default("inline"),
  INNGEST_EVENT_KEY: z.string().optional(),
  INNGEST_SIGNING_KEY: z.string().optional(),

  // AI (optional)
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-5-5"),
  // AI Analyst narrative provider (optional; the analyst is complete without one).
  // "none" = deterministic engine only. "ollama" = a free local model on this machine.
  ANALYST_LLM_PROVIDER: z.enum(["none", "ollama", "openai"]).default("none"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default("gpt-4o-mini"),
  OLLAMA_URL: z.string().default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: z.string().default("llama3.1"),

  // Abuse controls
  RATE_LIMIT_ANALYSES_PER_HOUR: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_SCANS_PER_HOUR: z.coerce.number().int().positive().default(10),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** [canonical name, accepted alias]. Names only — never values. */
export const ENV_ALIASES: ReadonlyArray<readonly [string, string]> = [
  ["AMAZON_CREATORS_CREDENTIAL_ID", "AMAZON_CREATORS_CLIENT_ID"],
  ["AMAZON_CREATORS_CREDENTIAL_SECRET", "AMAZON_CREATORS_CLIENT_SECRET"],
  ["AMAZON_ASSOCIATE_TAG", "AMAZON_PARTNER_TAG"],
];

/** The only NEXT_PUBLIC_ variables Arbitra uses — both are public by design (URL + publishable key). */
const PUBLIC_ALLOWED = new Set(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]);

/**
 * NAMES of NEXT_PUBLIC_ variables that look like they carry a credential. Next.js inlines every
 * NEXT_PUBLIC_ value into browser bundles, so a key there would be public. Never returns values.
 */
export function publicSecretVariables(source: Record<string, string | undefined> = process.env): string[] {
  return Object.keys(source)
    .filter((k) => k.startsWith("NEXT_PUBLIC_") && !PUBLIC_ALLOWED.has(k) && /KEY|SECRET|TOKEN|PASSWORD|CLIENT_ID|PARTNER_TAG|CREDENTIAL/i.test(k) && (source[k] ?? "").trim() !== "")
    .sort();
}

export function env(): Env {
  if (cached) return cached;
  // Treat empty values (e.g. `EBAY_CLIENT_ID=` copied from .env.example) as unset.
  const cleaned: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  // Accepted alternative names (values are never logged): the Amazon Creators names used in
  // Associates Central map onto the existing official Creators API provider.
  for (const [canonical, alias] of ENV_ALIASES) if (!cleaned[canonical] && cleaned[alias]) cleaned[canonical] = cleaned[alias];
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function authMode(): "local" | "supabase" {
  const e = env();
  if (e.AUTH_MODE) return e.AUTH_MODE;
  return e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ? "supabase" : "local";
}

/** Fail fast on settings that are unsafe in production. */
export function assertProductionSafety() {
  const e = env();
  const leaks = publicSecretVariables();
  if (leaks.length && e.NODE_ENV !== "production") console.warn(JSON.stringify({ event: "public-secret-variables", names: leaks, fix: "move these to server-only variables (no NEXT_PUBLIC_ prefix)" }));
  if (e.NODE_ENV !== "production") return;
  const problems: string[] = [];
  if (leaks.length) problems.push(`${leaks.join(", ")} would be inlined into browser bundles — credentials must never use a NEXT_PUBLIC_ variable`);
  if (authMode() === "local" && (!e.SESSION_SECRET || e.SESSION_SECRET.length < 32)) problems.push("SESSION_SECRET must be at least 32 characters");
  if (!e.ENCRYPTION_KEY) problems.push("ENCRYPTION_KEY is required");
  if (problems.length) throw new Error(`Unsafe production configuration: ${problems.join("; ")}`);
}
