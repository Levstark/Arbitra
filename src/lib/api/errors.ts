import { AmazonUrlError } from "@/lib/domain/amazon-url";
import { ProviderError } from "@/lib/providers/types";

/**
 * Application errors with stable codes and messages that tell the user what
 * happened and what to do next — never "Something went wrong".
 */

export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "INVALID_URL"
  | "UNSUPPORTED_MARKETPLACE"
  | "PRODUCT_UNAVAILABLE"
  | "NO_MATCHES"
  | "RATE_LIMITED"
  | "PROVIDER_AUTH"
  | "PROVIDER_ACCESS"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_NOT_CONFIGURED"
  | "MANUAL_SOURCE_REQUIRED"
  | "SUPPLIER_PRICE_UNAVAILABLE"
  | "DUPLICATE_SCAN"
  | "JOB_FAILED"
  | "CONFLICT"
  | "INTERNAL";

const STATUS: Record<AppErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  INVALID_URL: 400,
  UNSUPPORTED_MARKETPLACE: 400,
  PRODUCT_UNAVAILABLE: 404,
  NO_MATCHES: 404,
  RATE_LIMITED: 429,
  PROVIDER_AUTH: 502,
  PROVIDER_ACCESS: 502,
  PROVIDER_UNAVAILABLE: 503,
  PROVIDER_NOT_CONFIGURED: 503,
  MANUAL_SOURCE_REQUIRED: 422,
  SUPPLIER_PRICE_UNAVAILABLE: 422,
  DUPLICATE_SCAN: 409,
  JOB_FAILED: 500,
  CONFLICT: 409,
  INTERNAL: 500,
};

export class AppError extends Error {
  constructor(
    public code: AppErrorCode,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
  get status() {
    return STATUS[this.code];
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof AmazonUrlError) {
    return new AppError(err.code === "UNSUPPORTED_MARKETPLACE" ? "UNSUPPORTED_MARKETPLACE" : "INVALID_URL", err.message, { reason: err.code });
  }
  if (err instanceof ProviderError) {
    const map: Record<ProviderError["code"], AppErrorCode> = {
      NOT_CONFIGURED: "PROVIDER_NOT_CONFIGURED",
      AUTH_FAILED: "PROVIDER_AUTH",
      ACCESS_DENIED: "PROVIDER_ACCESS",
      RATE_LIMITED: "RATE_LIMITED",
      NOT_FOUND: "PRODUCT_UNAVAILABLE",
      UNAVAILABLE: "PROVIDER_UNAVAILABLE",
      BAD_RESPONSE: "PROVIDER_UNAVAILABLE",
      MANUAL_INPUT_REQUIRED: "MANUAL_SOURCE_REQUIRED",
    };
    return new AppError(map[err.code], err.message, { provider: err.provider, retryAfterSeconds: err.retryAfterSeconds });
  }
  // External Intelligence connector errors (duck-typed so this module stays dependency-free).
  if (err instanceof Error && err.name === "ExternalError") {
    const e = err as Error & { code: string; provider: string; retryAfterSeconds: number | null };
    const map: Record<string, AppErrorCode> = {
      NOT_CONFIGURED: "PROVIDER_NOT_CONFIGURED",
      AUTH_FAILED: "PROVIDER_AUTH",
      ACCESS_DENIED: "PROVIDER_ACCESS",
      RATE_LIMITED: "RATE_LIMITED",
      NOT_FOUND: "NOT_FOUND",
      INVALID_INPUT: "VALIDATION",
      NOT_IMPLEMENTED: "PROVIDER_NOT_CONFIGURED",
    };
    return new AppError(map[e.code] ?? "PROVIDER_UNAVAILABLE", e.message, { provider: e.provider, retryAfterSeconds: e.retryAfterSeconds });
  }
  if (err && typeof err === "object" && "issues" in err && Array.isArray((err as { issues: unknown[] }).issues)) {
    const issues = (err as { issues: Array<{ path: Array<string | number>; message: string }> }).issues;
    const first = issues[0];
    return new AppError("VALIDATION", first ? `${first.path.join(".") || "Input"}: ${first.message}` : "Invalid input", {
      issues: issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  // Postgres "invalid input syntax" (e.g. a malformed uuid in a URL) means the item can't exist.
  const pgCode = (err as { code?: unknown; cause?: { code?: unknown } } | null)?.code ?? (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  if (pgCode === "22P02") return new AppError("NOT_FOUND", "Not found.");
  const reference = crypto.randomUUID();
  console.error(JSON.stringify({ reference, event: "request-failed", code: typeof pgCode === "string" ? pgCode : "INTERNAL" }));
  return new AppError("INTERNAL", `The request could not be completed. Please try again. Reference: ${reference}`, { reference });
}
