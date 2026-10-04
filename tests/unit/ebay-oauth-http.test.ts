import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ebayHealth, resetEbayHealth } from "@/lib/providers/ebay/health";
import { ebayHttp, EbayApiError } from "@/lib/providers/ebay/http";
import { getEbayAppToken, invalidateEbayToken, resetEbayTokenCache, TOKEN_REFRESH_MARGIN_MS } from "@/lib/providers/ebay/oauth";
import { ProviderError } from "@/lib/providers/types";
import { fixture, json, mockFetch, noSleep, TOKEN_PATH } from "../helpers/ebay-mock";

/** Await a call that must fail and return its error. */
async function failure(p: Promise<unknown>): Promise<EbayApiError> {
  try {
    await p;
  } catch (e) {
    return e as EbayApiError;
  }
  throw new Error("expected the call to fail");
}
const sleeper = () => vi.fn<(ms: number) => Promise<void>>(async () => {});

const prod = { clientId: "TestApp-PRD-0000", clientSecret: "PRD-secret-0000", environment: "production" as const };
const sandbox = { clientId: "TestApp-SBX-0000", clientSecret: "SBX-secret-0000", environment: "sandbox" as const };

beforeEach(() => {
  resetEbayTokenCache();
  resetEbayHealth();
});
afterEach(() => vi.useRealTimers());

describe("eBay OAuth (client credentials)", () => {
  it("requests a token with Basic auth, form body and the public scope — production host", async () => {
    const m = mockFetch({ [TOKEN_PATH]: () => json(fixture("oauth-token.json")) });
    const token = await getEbayAppToken(prod, undefined, { fetch: m.fetch, sleep: noSleep });
    expect(token).toBe("v^1.1#i^1#test-token-not-real");
    const call = m.calls[0];
    expect(call.url.origin).toBe("https://api.ebay.com");
    expect(call.method).toBe("POST");
    expect(call.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(call.headers.authorization).toBe(`Basic ${Buffer.from("TestApp-PRD-0000:PRD-secret-0000").toString("base64")}`);
    const body = new URLSearchParams(call.body!);
    expect(body.get("grant_type")).toBe("client_credentials");
    expect(body.get("scope")).toBe("https://api.ebay.com/oauth/api_scope");
  });

  it("uses the sandbox host for sandbox credentials", async () => {
    const m = mockFetch({ [TOKEN_PATH]: () => json(fixture("oauth-token.json")) });
    await getEbayAppToken(sandbox, undefined, { fetch: m.fetch, sleep: noSleep });
    expect(m.calls[0].url.origin).toBe("https://api.sandbox.ebay.com");
  });

  it("caches the token and refreshes it shortly before expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T09:00:00Z"));
    const m = mockFetch({ [TOKEN_PATH]: () => json(fixture("oauth-token.json")) });
    const deps = { fetch: m.fetch, sleep: noSleep };
    await getEbayAppToken(prod, undefined, deps);
    await getEbayAppToken(prod, undefined, deps);
    expect(m.count("/identity")).toBe(1);
    // still valid just before the refresh margin
    vi.setSystemTime(new Date(Date.parse("2026-10-05T09:00:00Z") + 7200_000 - TOKEN_REFRESH_MARGIN_MS - 1000));
    await getEbayAppToken(prod, undefined, deps);
    expect(m.count("/identity")).toBe(1);
    // inside the margin → refresh
    vi.setSystemTime(new Date(Date.parse("2026-10-05T09:00:00Z") + 7200_000 - TOKEN_REFRESH_MARGIN_MS + 1000));
    await getEbayAppToken(prod, undefined, deps);
    expect(m.count("/identity")).toBe(2);
    expect(ebayHealth("production").token.requestsToday).toBe(2);
  });

  it("shares one in-flight token request between concurrent callers", async () => {
    let resolve!: () => void;
    const gate = new Promise<void>((r) => (resolve = r));
    const m = mockFetch({ [TOKEN_PATH]: async () => (await gate, json(fixture("oauth-token.json"))) });
    const deps = { fetch: m.fetch, sleep: noSleep };
    const all = Promise.all([getEbayAppToken(prod, undefined, deps), getEbayAppToken(prod, undefined, deps), getEbayAppToken(prod, undefined, deps)]);
    resolve();
    expect(new Set(await all).size).toBe(1);
    expect(m.count("/identity")).toBe(1);
  });

  it("caches separately per environment and scope, and invalidates on demand", async () => {
    const m = mockFetch({ [TOKEN_PATH]: () => json(fixture("oauth-token.json")) });
    const deps = { fetch: m.fetch, sleep: noSleep };
    await getEbayAppToken(prod, undefined, deps);
    await getEbayAppToken(sandbox, undefined, deps);
    await getEbayAppToken(prod, "https://api.ebay.com/oauth/api_scope/buy.marketplace.insights", deps);
    expect(m.count("/identity")).toBe(3);
    invalidateEbayToken(prod);
    await getEbayAppToken(prod, undefined, deps);
    expect(m.count("/identity")).toBe(4);
  });

  it("gives a clear AUTH_FAILED error for wrong App ID / Cert ID (invalid_client)", async () => {
    const m = mockFetch({ [TOKEN_PATH]: () => json(fixture("oauth-invalid-client.json"), 401) });
    const err = await failure(getEbayAppToken(prod, undefined, { fetch: m.fetch, sleep: noSleep }));
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe("AUTH_FAILED");
    expect(err.message).toMatch(/App ID \/ Cert ID/);
    expect(err.message).not.toContain("PRD-secret-0000");
    expect(ebayHealth("production").status).toBe("auth_error");
  });

  it("refuses to call eBay without credentials (NOT_CONFIGURED)", async () => {
    const m = mockFetch({});
    const err = await failure(getEbayAppToken({ clientId: "", clientSecret: "", environment: "production" }, undefined, { fetch: m.fetch }));
    expect(err.code).toBe("NOT_CONFIGURED");
    expect(m.calls).toHaveLength(0);
  });

  it("retries a token request after a transient 503, then succeeds", async () => {
    const m = mockFetch({ [TOKEN_PATH]: [() => json(fixture("error-internal.json"), 503), () => json(fixture("oauth-token.json"))] });
    const sleep = sleeper();
    await expect(getEbayAppToken(prod, undefined, { fetch: m.fetch, sleep })).resolves.toBeTruthy();
    expect(m.count("/identity")).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});

describe("eBay HTTP: retries, timeouts, rate limits and error mapping", () => {
  const req = (url = "https://api.ebay.com/buy/browse/v1/item/x") => ({ url, environment: "production" });

  it("retries 500/502/503/504 with backoff and gives up after the retry budget", async () => {
    const m = mockFetch({ "GET /buy/browse/v1/item/x": () => json(fixture("error-internal.json"), 500) });
    const sleep = sleeper();
    const err = await failure(ebayHttp(req(), { fetch: m.fetch, sleep, random: () => 0.5 }));
    expect(err).toBeInstanceOf(EbayApiError);
    expect(err.code).toBe("UNAVAILABLE");
    expect(err.errorId).toBe(12000);
    expect(m.calls).toHaveLength(3); // 1 + 2 retries
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([300, 900]);
  });

  it("waits for a short Retry-After on 429 and then succeeds", async () => {
    const m = mockFetch({ "GET /buy/browse/v1/item/x": [() => json(fixture("error-rate-limit.json"), 429, { "retry-after": "2" }), () => json({ ok: true })] });
    const sleep = sleeper();
    await expect(ebayHttp(req(), { fetch: m.fetch, sleep })).resolves.toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("reports RATE_LIMITED when Retry-After is long, then fails fast without calling eBay", async () => {
    const m = mockFetch({ "GET /buy/browse/v1/item/x": () => json(fixture("error-rate-limit.json"), 429, { "retry-after": "120" }) });
    const err = await failure(ebayHttp(req(), { fetch: m.fetch, sleep: noSleep }));
    expect(err.code).toBe("RATE_LIMITED");
    expect(err.retryAfterSeconds).toBe(120);
    expect(ebayHealth("production").status).toBe("rate_limited");
    const again = await failure(ebayHttp(req(), { fetch: m.fetch, sleep: noSleep }));
    expect(again.code).toBe("RATE_LIMITED");
    expect(m.calls).toHaveLength(1); // the second call never reached eBay
  });

  it("turns a timeout into UNAVAILABLE after retrying", async () => {
    const slow = (async (_u: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as typeof fetch;
    const err = await failure(ebayHttp({ ...req(), timeoutMs: 5, retries: 1 }, { fetch: slow, sleep: noSleep }));
    expect(err.code).toBe("UNAVAILABLE");
    expect(err.message).toMatch(/didn't respond in time/);
  });

  it("does not retry 400s and keeps eBay's error id and message", async () => {
    const m = mockFetch({ "GET /buy/browse/v1/item/x": () => json(fixture("error-bad-request.json"), 400) });
    const err = await failure(ebayHttp(req(), { fetch: m.fetch, sleep: noSleep }));
    expect(err.code).toBe("BAD_RESPONSE");
    expect(err.errorId).toBe(12001);
    expect(err.message).toMatch(/valid 'q'/);
    expect(m.calls).toHaveLength(1);
  });

  it("maps 401/403/404 and treats 404 as normal for health", async () => {
    const m = mockFetch({
      "GET /a": () => json(fixture("error-invalid-token.json"), 401),
      "GET /b": () => json({ errors: [{ errorId: 1100, message: "Access denied" }] }, 403),
      "GET /c": () => json({ errors: [{ errorId: 11001, message: "The specified item ID was not found." }] }, 404),
    });
    const deps = { fetch: m.fetch, sleep: noSleep };
    expect((await failure(ebayHttp({ url: "https://api.ebay.com/a", environment: "production" }, deps))).code).toBe("AUTH_FAILED");
    expect((await failure(ebayHttp({ url: "https://api.ebay.com/b", environment: "production" }, deps))).code).toBe("ACCESS_DENIED");
    expect(ebayHealth("production").status).toBe("access_denied");
    expect((await failure(ebayHttp({ url: "https://api.ebay.com/c", environment: "production" }, deps))).code).toBe("NOT_FOUND");
    expect(ebayHealth("production").lastError?.code).toBe("ACCESS_DENIED"); // 404 didn't overwrite health
  });

  it("rejects a non-JSON success body as BAD_RESPONSE", async () => {
    const m = mockFetch({ "GET /buy/browse/v1/item/x": () => new Response("<html>maintenance</html>", { status: 200 }) });
    const err = await failure(ebayHttp(req(), { fetch: m.fetch, sleep: noSleep }));
    expect(err.code).toBe("BAD_RESPONSE");
  });
});
