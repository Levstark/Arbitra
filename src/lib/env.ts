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

const isProd = process.env.NODE_ENV === "production";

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
  DATA_MODE: z.enum(["auto", "demo", "live"]).default("auto"),
  ALLOW_DEMO_DATA: bool(!isProd),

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
  ANALYST_LLM_PROVIDER: z.enum(["none", "ollama"]).default("none"),
  OLLAMA_URL: z.string().default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: z.string().default("llama3.1"),

  // Abuse controls
  RATE_LIMIT_ANALYSES_PER_HOUR: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_SCANS_PER_HOUR: z.coerce.number().int().positive().default(10),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  // Treat empty values (e.g. `EBAY_CLIENT_ID=` copied from .env.example) as unset.
  const cleaned = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""));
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
  if (e.NODE_ENV !== "production") return;
  const problems: string[] = [];
  if (authMode() === "local" && (!e.SESSION_SECRET || e.SESSION_SECRET.length < 32)) problems.push("SESSION_SECRET must be at least 32 characters");
  if (!e.ENCRYPTION_KEY) problems.push("ENCRYPTION_KEY is required");
  if (problems.length) throw new Error(`Unsafe production configuration: ${problems.join("; ")}`);
}
