import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheClear } from "@/lib/external/cache";
import { credentialFor, isConfigured, missingSettings, publicSecretLeaks, redactSecrets } from "@/lib/external/config";
import { runConnector, type ExternalConnector } from "@/lib/external/connector";
import { dedupeKeyFor, externalFreshness, safeSourceUrl, validateObservation } from "@/lib/external/contract";
import { classifyCompaniesHouse, companiesHouseConnector, companyProfileInput, normaliseCompanyProfile, normaliseCompanySearch, searchCompanies } from "@/lib/external/connectors/companies-house";
import { convert, fxConnector, fxObservation, parseFrankfurter } from "@/lib/external/connectors/fx";
import { classifyGdelt, gdeltConnector, gdeltDate, gdeltQuery, normaliseGdelt } from "@/lib/external/connectors/gdelt";
import { normaliseOff, offInput, openFoodFactsConnector, validGtin } from "@/lib/external/connectors/open-food-facts";
import { normaliseThirdPartyReviews, placeholderStatus } from "@/lib/external/connectors/placeholders";
import { classifyYoutube, normaliseYoutube, youtubeConnector } from "@/lib/external/connectors/youtube";
import { ExternalError, externalRequest, resetRuntime, runtimeState, type ExternalHttpDeps } from "@/lib/external/http";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LIMITS, type ExternalObservation } from "@/lib/external/types";
import { publicSecretVariables } from "@/lib/env";

/**
 * External Intelligence connectors with MOCKED providers only (no network in the normal suite):
 * normalisation for every live connector, the shared HTTP layer (timeouts, finite retries,
 * Retry-After, fail-fast rate-limit windows, malformed responses, downtime), missing / invalid
 * credentials, the observation contract (forbidden metric names, unsafe URLs, missing values),
 * dedupe keys, freshness, caching, secret redaction and client-bundle safety.
 */

const NOW = new Date("2026-10-06T12:00:00Z");
const YT_KEY = "yt-TEST-key-0123456789-secret";
const CH_KEY = "ch-TEST-key-abcdef-secret";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const text = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/plain" } });

function mockFetch(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: { ...((init?.headers as Record<string, string>) ?? {}) } });
    return handler(new URL(String(input)), init ?? {});
  }) as typeof fetch;
  return { f, calls };
}

function deps(f: typeof fetch, extra: Partial<ExternalHttpDeps> = {}): ExternalHttpDeps {
  return { fetch: f, sleep: async () => {}, random: () => 0, ...extra };
}

beforeEach(() => {
  resetRuntime();
  cacheClear();
  vi.stubEnv("YOUTUBE_API_KEY", YT_KEY);
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", CH_KEY);
});
afterEach(() => vi.unstubAllEnvs());

/** Every observation a connector returns must pass the contract and say what it is NOT. */
function assertContract(obs: ExternalObservation[]) {
  for (const o of obs) {
    const v = validateObservation(o);
    expect(v.ok, JSON.stringify(v)).toBe(true);
    expect(o.metric).not.toMatch(/sales|sold|demand|revenue|orders|reliab|trust/);
    expect(o.provenanceLabel).toBe(EXTERNAL_PROVIDERS[o.provider].provenanceLabel);
    expect(o.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    if (o.rawValue === null) expect(o.missingFields.length + (o.confidence === 0 ? 1 : 0)).toBeGreaterThan(0);
  }
  expect(JSON.stringify(obs)).not.toContain(YT_KEY);
  expect(JSON.stringify(obs)).not.toContain(CH_KEY);
}

// ---------------------------------------------------------------------------
// fixtures (shapes probed from the real APIs; values invented)
// ---------------------------------------------------------------------------

const ytSearch = {
  pageInfo: { totalResults: 1200 },
  items: [
    { id: { videoId: "vidAAAAAAA1" }, snippet: { publishedAt: "2026-10-01T10:00:00Z", channelId: "ch1", channelTitle: "Pet Tech", title: "Best pet water fountain 2026" } },
    { id: { videoId: "vidBBBBBBB2" }, snippet: { publishedAt: "2026-09-25T10:00:00Z", channelId: "ch2", channelTitle: "Cat Life", title: "Quiet fountain review" } },
    { id: { videoId: "vidCCCCCCC3" }, snippet: { publishedAt: "2026-09-20T10:00:00Z", channelId: "ch1", channelTitle: "Pet Tech", title: "Fountain cleaning" } },
  ],
};
const ytVideos = {
  items: [
    { id: "vidAAAAAAA1", statistics: { viewCount: "120000", likeCount: "3000", commentCount: "150" } },
    { id: "vidBBBBBBB2", statistics: { viewCount: "40000", commentCount: "20" } },
    { id: "vidCCCCCCC3", statistics: { viewCount: "5000", likeCount: "100", commentCount: "5" } },
  ],
};
const chProfile = (over: Record<string, unknown> = {}) => ({
  company_number: "01234567",
  company_name: "PETWARE SUPPLIES LTD",
  company_status: "active",
  date_of_creation: "2015-03-02",
  type: "ltd",
  jurisdiction: "england-wales",
  sic_codes: ["46900"],
  registered_office_address: { locality: "Leeds", postal_code: "LS1 4AP", country: "England" },
  has_insolvency_history: false,
  accounts: { overdue: false, next_due: "2027-03-31", last_accounts: { made_up_to: "2025-06-30" } },
  confirmation_statement: { overdue: false, next_due: "2027-01-10" },
  ...over,
});
const gdeltBody = {
  articles: [
    { url: "https://news.example.com/a?utm_source=x", title: "Pet fountain recall announced by maker", seendate: "20261005T121500Z", domain: "news.example.com", sourcecountry: "United Kingdom" },
    { url: "https://news.example.com/a", title: "Pet fountain recall announced by maker", seendate: "20261005T121500Z", domain: "news.example.com" },
    { url: "https://other.example.org/b", title: "Pet Fountain Recall Announced By Maker!", seendate: "20261005T130000Z", domain: "other.example.org" },
    { url: "https://third.example.net/c", title: "New quiet pet fountains reviewed", seendate: "20261004T090000Z", domain: "third.example.net" },
    { url: "javascript:alert(1)", title: "bad link", seendate: "20261004T090000Z" },
  ],
};

// ---------------------------------------------------------------------------

describe("YouTube Data API v3 — social interest only", () => {
  const input = { query: "pet water fountain", region: "GB", days: 30 };

  it("normalises search + statistics into social-interest observations, never sales", () => {
    const { observations, warnings } = normaliseYoutube(input, ytSearch, ytVideos, NOW.toISOString());
    assertContract(observations);
    expect(warnings).toEqual([]);
    const by = Object.fromEntries(observations.map((o) => [o.metric, o]));
    expect(by.recent_video_count.rawValue).toBe(3);
    expect(by.recent_video_count.origin).toBe("observed");
    expect(by.sample_view_count_sum.rawValue).toBe(165000);
    expect(by.sample_view_count_sum.origin).toBe("inferred");
    // likes hidden on one video → counted as missing, never as 0
    expect(by.sample_engagement_count_sum.missingFields.join(" ")).toMatch(/likeCount \(hidden on 1\)/);
    for (const o of observations) {
      expect(o.signalClass).toBe("social_interest");
      expect(o.provenance).toBe("EXTERNAL_API");
      expect(o.interpretation).toContain(SIGNAL_CLASS_LIMITS.social_interest);
    }
    expect((by.recent_video_count.details.topVideos as Array<{ views: number }>)[0].views).toBe(120000);
  });

  it("keeps unavailable statistics unavailable", () => {
    const { observations, warnings } = normaliseYoutube(input, ytSearch, { items: [] }, NOW.toISOString());
    assertContract(observations);
    const views = observations.find((o) => o.metric === "sample_view_count_sum")!;
    expect(views.rawValue).toBeNull();
    expect(views.missingFields).toContain("viewCount");
    expect(views.confidence).toBe(0);
    expect(warnings[0]).toMatch(/no public statistics/);
  });

  it("rejects a malformed response", () => {
    expect(() => normaliseYoutube(input, { kind: "nope" }, null, NOW.toISOString())).toThrow();
  });

  it("classifies YouTube's 403 envelope: quota → RATE LIMITED, bad key → AUTH, API off → ACCESS", () => {
    const env = (reason: string, message = "x") => ({ error: { code: 403, message, errors: [{ reason, message }] } });
    expect(classifyYoutube(403, env("quotaExceeded"))).toBe("RATE_LIMITED");
    expect(classifyYoutube(400, env("keyInvalid", "API key not valid. Please pass a valid API key."))).toBe("AUTH_FAILED");
    expect(classifyYoutube(403, env("accessNotConfigured"))).toBe("ACCESS_DENIED");
    expect(classifyYoutube(200, {})).toBeNull();
  });

  it("fetches through the shared layer; the key goes only to googleapis and never into results", async () => {
    const { f, calls } = mockFetch((u) => (u.pathname.endsWith("/search") ? json(200, ytSearch) : json(200, ytVideos)));
    const r = await runConnector(youtubeConnector, input, { now: NOW, deps: deps(f) });
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(new URL(c.url).host).toBe("www.googleapis.com");
      expect(new URL(c.url).searchParams.get("key")).toBe(YT_KEY);
    }
    expect(new URL(calls[0].url).searchParams.get("publishedAfter")).toBe("2026-09-06T12:00:00Z");
    assertContract(r.observations);
    expect(r.observations[0].sourceUrl).toBe("https://www.youtube.com/results?search_query=pet%20water%20fountain");
  });

  it("invalid credentials → AUTH_FAILED with a redacted message, and the check reports ERROR", async () => {
    const { f } = mockFetch((u) => json(400, { error: { code: 400, message: `API key not valid: ${u.searchParams.get("key")}`, errors: [{ reason: "keyInvalid" }] } }));
    const err = await runConnector(youtubeConnector, input, { now: NOW, deps: deps(f) }).catch((e) => e);
    expect(err).toBeInstanceOf(ExternalError);
    expect(err.code).toBe("AUTH_FAILED");
    expect(err.message).not.toContain(YT_KEY);
    resetRuntime();
    const check = await youtubeConnector.check({ now: NOW, deps: deps(f) });
    expect(check.status).toBe("ERROR");
    expect(check.code).toBe("AUTH_FAILED");
    expect(JSON.stringify(check)).not.toContain(YT_KEY);
  });

  it("quota exhausted → RATE LIMITED and later calls fail fast for the provider's window", async () => {
    const { f, calls } = mockFetch(() => json(403, { error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } }));
    const err = await runConnector(youtubeConnector, input, { now: NOW, deps: deps(f) }).catch((e) => e);
    expect(err.code).toBe("RATE_LIMITED");
    expect(runtimeState("youtube").rateLimitedUntil).not.toBeNull();
    const n = calls.length;
    const again = await runConnector(youtubeConnector, { ...input, query: "another query" }, { now: NOW, deps: deps(f), noCache: true }).catch((e) => e);
    expect(again.code).toBe("RATE_LIMITED");
    expect(calls.length).toBe(n); // no request was sent
  });

  it("missing credentials → NOT CONFIGURED without any request", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    expect(isConfigured("youtube")).toBe(false);
    expect(missingSettings("youtube")).toEqual(["YOUTUBE_API_KEY"]);
    const { f, calls } = mockFetch(() => json(200, ytSearch));
    const err = await runConnector(youtubeConnector, input, { now: NOW, deps: deps(f) }).catch((e) => e);
    expect(err.code).toBe("NOT_CONFIGURED");
    expect(calls).toHaveLength(0);
  });

  it("caches identical requests (no quota spent) until the TTL passes", async () => {
    const { f, calls } = mockFetch((u) => (u.pathname.endsWith("/search") ? json(200, ytSearch) : json(200, ytVideos)));
    const a = await runConnector(youtubeConnector, input, { now: NOW, deps: deps(f) });
    const b = await runConnector(youtubeConnector, { ...input, query: "  Pet Water Fountain " }, { now: new Date(NOW.getTime() + 60_000), deps: deps(f) });
    expect(a.cached).toBe(false);
    expect(b.cached).toBe(true);
    expect(calls).toHaveLength(2);
    const later = await runConnector(youtubeConnector, input, { now: new Date(NOW.getTime() + EXTERNAL_PROVIDERS.youtube.cacheTtlMs + 1000), deps: deps(f) });
    expect(later.cached).toBe(false);
    expect(calls).toHaveLength(4);
  });
});

describe("Companies House — registration is never a guarantee", () => {
  it("normalises a profile: status, incorporation date, filings; no officers", () => {
    const obs = normaliseCompanyProfile(companyProfileInput.parse({ companyNumber: "1234567" }), chProfile(), NOW);
    assertContract(obs);
    const by = Object.fromEntries(obs.map((o) => [o.metric, o]));
    expect(by.company_status.rawValue).toBe("active");
    expect(by.incorporation_date.rawValue).toBe("2015-03-02");
    expect(by.filings_overdue.rawValue).toBe("none");
    for (const o of obs) {
      expect(o.interpretation).toContain(SIGNAL_CLASS_LIMITS.company_registration);
      expect(o.provenanceLabel).toMatch(/Companies House/);
      expect(o.sourceUrl).toBe("https://find-and-update.company-information.service.gov.uk/company/01234567");
    }
    expect(JSON.stringify(obs)).not.toMatch(/officer_list|date_of_birth|"officers":\[/);
    expect(by.company_status.details.officers).toMatch(/not fetched/);
  });

  it("flags a dissolved company and overdue filings as risks to check — still no trust claim", () => {
    const obs = normaliseCompanyProfile(companyProfileInput.parse({ companyNumber: "01234567" }), chProfile({ company_status: "dissolved", date_of_cessation: "2026-01-05", accounts: { overdue: true }, confirmation_statement: null }), NOW);
    const by = Object.fromEntries(obs.map((o) => [o.metric, o]));
    expect(by.company_status.interpretation).toMatch(/dissolved.*supplier risk to check/);
    expect(by.filings_overdue.rawValue).toBe("annual accounts");
    // missing confirmation statement stays missing
    expect(by.filings_overdue.missingFields).toContain("confirmation_statement.overdue");
  });

  it("validates company numbers and search results", () => {
    expect(companyProfileInput.parse({ companyNumber: " 123 " }).companyNumber).toBe("00000123");
    expect(companyProfileInput.parse({ companyNumber: "sc123456" }).companyNumber).toBe("SC123456");
    expect(companyProfileInput.safeParse({ companyNumber: "not-a-number" }).success).toBe(false);
    const hits = normaliseCompanySearch({ items: [{ company_number: "01234567", title: "PETWARE SUPPLIES LTD", company_status: "active" }, { company_number: "bad", title: "x" }] });
    expect(hits.map((h) => h.companyNumber)).toEqual(["01234567"]);
    expect(() => normaliseCompanySearch({})).toThrow();
  });

  it("sends the key only as Basic auth to the API; 401 → AUTH_FAILED (redacted)", async () => {
    expect(classifyCompaniesHouse(401)).toBe("AUTH_FAILED");
    const { f, calls } = mockFetch(() => json(401, { error: "Invalid Authorization", type: "ch:service" }));
    const err = await searchCompanies("petware", { now: NOW, deps: deps(f) }).catch((e) => e);
    expect(err.code).toBe("AUTH_FAILED");
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from(`${CH_KEY}:`).toString("base64")}`);
    expect(new URL(calls[0].url).host).toBe("api.company-information.service.gov.uk");
    expect(err.message).not.toContain(CH_KEY);
  });

  it("not configured → NOT CONFIGURED, nothing sent", async () => {
    vi.stubEnv("COMPANIES_HOUSE_API_KEY", "");
    const { f, calls } = mockFetch(() => json(200, chProfile()));
    expect((await runConnector(companiesHouseConnector, { companyNumber: "01234567" }, { now: NOW, deps: deps(f) }).catch((e) => e)).code).toBe("NOT_CONFIGURED");
    expect((await searchCompanies("petware", { now: NOW, deps: deps(f) }).catch((e) => e)).code).toBe("NOT_CONFIGURED");
    expect(calls).toHaveLength(0);
  });

  it("malformed profile → BAD_RESPONSE", async () => {
    const { f } = mockFetch(() => json(200, { unexpected: true }));
    expect((await runConnector(companiesHouseConnector, { companyNumber: "01234567" }, { now: NOW, deps: deps(f) }).catch((e) => e)).code).toBe("BAD_RESPONSE");
  });
});

describe("GDELT — news attention, never demand", () => {
  const input = { query: "pet water fountain", days: 7, sourceCountry: null };

  it("deduplicates repeated stories (same URL, tracking variants, same headline) and keeps provenance", () => {
    const { observations, warnings } = normaliseGdelt(input, gdeltBody, NOW.toISOString());
    assertContract(observations);
    const by = Object.fromEntries(observations.map((o) => [o.metric, o]));
    expect(by.article_count.rawValue).toBe(2);
    expect(by.article_count.details.duplicatesRemoved).toBe(2);
    expect(warnings[0]).toMatch(/2 repeated stories were counted once/);
    const arts = by.article_count.details.articles as Array<{ url: string; domain: string; seenAt: string }>;
    expect(arts[0]).toMatchObject({ url: "https://news.example.com/a", domain: "news.example.com", seenAt: "2026-10-05T12:15:00Z" });
    expect(by.risk_article_count.rawValue).toBe(1);
    expect(by.risk_article_count.origin).toBe("inferred");
    for (const o of observations) expect(o.interpretation).toContain(SIGNAL_CLASS_LIMITS.news_attention);
    expect(by.article_count.observedAt).toBe("2026-10-05T12:15:00Z");
  });

  it("builds safe keyword queries and parses dates", () => {
    expect(gdeltQuery("Pet-Water Fountain (2L)!", null)).toBe("pet water fountain sourcelang:english");
    expect(gdeltQuery("a b", null)).toBeNull();
    expect(gdeltDate("20261005T121500Z")).toBe("2026-10-05T12:15:00Z");
    expect(gdeltDate("yesterday")).toBeNull();
  });

  it("treats GDELT's plain-text throttle message as RATE LIMITED and spaces calls ≥ 5 s", async () => {
    expect(classifyGdelt(200, null, "Please limit requests to one every 5 seconds or contact us.")).toBe("RATE_LIMITED");
    expect(classifyGdelt(429, null, "")).toBe("RATE_LIMITED");
    expect(classifyGdelt(200, null, "Your search was too short.")).toBe("INVALID_INPUT");
    let t = NOW.getTime();
    const slept: number[] = [];
    const { f } = mockFetch(() => json(200, gdeltBody));
    const d = deps(f, { now: () => t, sleep: async (ms) => void slept.push(ms) });
    await runConnector(gdeltConnector, input, { now: NOW, deps: d, noCache: true });
    t += 1_000;
    await runConnector(gdeltConnector, { ...input, query: "cat water fountain" }, { now: NOW, deps: d, noCache: true });
    expect(slept).toContain(4_500);
  });

  it("downtime: 503 is retried a finite number of times, then UNAVAILABLE", async () => {
    const { f, calls } = mockFetch(() => text(503, "Service Unavailable"));
    const err = await runConnector(gdeltConnector, input, { now: NOW, deps: deps(f) }).catch((e) => e);
    expect(err.code).toBe("UNAVAILABLE");
    expect(calls).toHaveLength(2); // 1 + 1 retry
  });

  it("malformed (non-JSON) body → BAD_RESPONSE", async () => {
    const { f } = mockFetch(() => text(200, "<html>oops</html>"));
    expect((await runConnector(gdeltConnector, input, { now: NOW, deps: deps(f) }).catch((e) => e)).code).toBe("BAD_RESPONSE");
  });
});

describe("Frankfurter FX — dated reference rates", () => {
  it("parses a rate with its date and refuses malformed answers", () => {
    expect(parseFrankfurter({ base: "USD", quote: "GBP" }, { amount: 1, base: "USD", date: "2026-10-05", rates: { GBP: 0.7472 } })).toEqual({ rate: 0.7472, rateDate: "2026-10-05" });
    expect(() => parseFrankfurter({ base: "USD", quote: "GBP" }, { base: "EUR", date: "2026-10-05", rates: { GBP: 0.8 } })).toThrow();
    expect(() => parseFrankfurter({ base: "USD", quote: "GBP" }, { date: "2026-10-05", rates: { GBP: -1 } })).toThrow();
    expect(() => parseFrankfurter({ base: "USD", quote: "GBP" }, { date: "yesterday", rates: { GBP: 0.8 } })).toThrow();
  });

  it("records the rate date and never presents an old rate as current", () => {
    const fresh = fxObservation({ base: "USD", quote: "GBP" }, 0.7472, "2026-10-05", NOW);
    assertContract([fresh]);
    expect(fresh.observedAt).toBe("2026-10-05T00:00:00Z");
    expect(fresh.details.stale).toBe(false);
    expect(fresh.interpretation).toMatch(/dated 2026-10-05 \(1 day old/);
    const old = fxObservation({ base: "USD", quote: "GBP" }, 0.75, "2026-09-28", NOW);
    expect(old.details.stale).toBe(true);
    expect(old.confidence).toBeLessThan(fresh.confidence);
    expect(old.interpretation).toMatch(/8 days old — stale, not current/);
    expect(externalFreshness("fx", old.observedAt, NOW)).toBe("STALE");
    expect(convert(12.5, 0.7472)).toBe(9.34);
  });

  it("same currency needs no request; a stale latest rate is fetched but flagged", async () => {
    const { f, calls } = mockFetch(() => json(200, { base: "USD", date: "2026-09-28", rates: { GBP: 0.75 } }));
    const same = await runConnector(fxConnector, { base: "GBP", quote: "GBP" }, { now: NOW, deps: deps(f) });
    expect(same.observations[0].rawValue).toBe(1);
    expect(calls).toHaveLength(0);
    const r = await runConnector(fxConnector, { base: "USD", quote: "GBP" }, { now: NOW, deps: deps(f) });
    expect(r.warnings[0]).toMatch(/dated 2026-09-28 — stale/);
    expect(new URL(calls[0].url).host).toBe("api.frankfurter.dev");
  });
});

describe("Open Food Facts — optional community data", () => {
  it("validates barcodes by check digit", () => {
    expect(validGtin("3017620422003")).toBe(true);
    expect(validGtin("3017620422004")).toBe(false);
    expect(validGtin("12345")).toBe(false);
    expect(offInput.safeParse({ barcode: "3017 6204 2200 3" }).success).toBe(true);
    expect(offInput.safeParse({ barcode: "3017620422004" }).success).toBe(false);
  });

  it("labels community provenance and keeps missing fields missing", () => {
    const o = normaliseOff({ barcode: "3017620422003" }, { status: 1, product: { product_name: "Hazelnut spread", brands: "Example", nutriments: { "sugars_100g": 56.3 } } }, NOW)!;
    assertContract([o]);
    expect(o.provenanceLabel).toMatch(/community/i);
    expect(o.missingFields).toEqual(expect.arrayContaining(["categories", "ingredients", "packaging", "quantity", "image", "nutriscore"]));
    expect(o.details.ingredients).toBeNull();
    expect((o.details.nutrition as Record<string, number>)["sugars_100g"]).toBe(56.3);
    expect(normaliseOff({ barcode: "3017620422003" }, { status: 0 }, NOW)).toBeNull();
  });

  it("an unknown barcode (404) is an empty result with a warning — not an error", async () => {
    const { f } = mockFetch(() => json(404, { status: 0, status_verbose: "product not found" }));
    const r = await runConnector(openFoodFactsConnector, { barcode: "3017620422003" }, { now: NOW, deps: deps(f) });
    expect(r.observations).toEqual([]);
    expect(r.warnings[0]).toMatch(/no product for barcode/);
  });

  it("sends an identifying User-Agent", async () => {
    const { f, calls } = mockFetch(() => json(200, { status: 1, product: { product_name: "X" } }));
    await runConnector(openFoodFactsConnector, { barcode: "3017620422003" }, { now: NOW, deps: deps(f) });
    expect(calls[0].headers["User-Agent"]).toMatch(/^Arbitra\//);
  });
});

describe("shared HTTP layer — finite timeouts and retries", () => {
  const req = { provider: "fx" as const, service: "Test", url: "https://api.example.test/x" };

  it("times out a hung provider (finite) → TIMEOUT", async () => {
    const f = ((_u: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as typeof fetch;
    const started = Date.now();
    const err = await externalRequest({ ...req, timeoutMs: 500, retries: 0 }, deps(f)).catch((e) => e);
    expect(err.code).toBe("TIMEOUT");
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it("retries 5xx and network errors at most twice, even if asked for more", async () => {
    const { f, calls } = mockFetch(() => text(502, "bad gateway"));
    const err = await externalRequest({ ...req, retries: 10 }, deps(f)).catch((e) => e);
    expect(err.code).toBe("UNAVAILABLE");
    expect(calls).toHaveLength(3);
    let n = 0;
    const flaky = (async () => {
      n++;
      if (n < 3) throw new TypeError("fetch failed");
      return json(200, { ok: true });
    }) as typeof fetch;
    expect((await externalRequest({ ...req, retries: 2 }, deps(flaky))).data).toEqual({ ok: true });
  });

  it("does not retry 4xx", async () => {
    const { f, calls } = mockFetch(() => json(404, {}));
    expect((await externalRequest({ ...req, retries: 2 }, deps(f)).catch((e) => e)).code).toBe("NOT_FOUND");
    expect(calls).toHaveLength(1);
  });

  it("waits once for a short Retry-After, otherwise opens a fail-fast window", async () => {
    let n = 0;
    const slept: number[] = [];
    const { f } = mockFetch(() => (++n === 1 ? json(429, {}, { "retry-after": "1" }) : json(200, { ok: 1 })));
    expect((await externalRequest({ ...req, retries: 1 }, deps(f, { sleep: async (ms) => void slept.push(ms) }))).data).toEqual({ ok: 1 });
    expect(slept).toContain(1000);

    resetRuntime();
    let t = NOW.getTime();
    const long = mockFetch(() => json(429, {}, { "retry-after": "120" }));
    const d = deps(long.f, { now: () => t });
    const e1 = await externalRequest({ ...req, retries: 1, rateLimitWindowS: 60 }, d).catch((e) => e);
    expect(e1.code).toBe("RATE_LIMITED");
    expect(e1.retryAfterSeconds).toBe(120);
    expect(long.calls).toHaveLength(1);
    const e2 = await externalRequest(req, d).catch((e) => e);
    expect(e2.code).toBe("RATE_LIMITED");
    expect(long.calls).toHaveLength(1); // failed fast, nothing sent
    t += 121_000;
    await externalRequest(req, d).catch(() => null);
    expect(long.calls).toHaveLength(2); // window over → tries again
  });
});

describe("External evidence contract", () => {
  const base = fxObservation({ base: "USD", quote: "GBP" }, 0.75, "2026-10-05", NOW);

  it("refuses metric names that silently convert one kind of fact into another", () => {
    for (const metric of ["estimated_sales", "units_sold", "demand_index", "supplier_reliability", "trust_score", "trustworthiness", "guaranteed_quality", "monthly_revenue", "orders", "conversions"]) {
      expect(validateObservation({ ...base, metric }).ok, metric).toBe(false);
    }
  });

  it("refuses wrong provenance / signal class for a provider and unsafe URLs", () => {
    expect(validateObservation({ ...base, provenance: "THIRD_PARTY" }).ok).toBe(false);
    expect(validateObservation({ ...base, signalClass: "social_interest" }).ok).toBe(false);
    expect(validateObservation({ ...base, sourceUrl: "https://api.frankfurter.dev/v1/latest?key=abc" }).ok).toBe(false);
    expect(validateObservation({ ...base, sourceUrl: "javascript:alert(1)" }).ok).toBe(false);
    expect(validateObservation({ ...base, unit: "count", rawValue: -3 }).ok).toBe(false);
    expect(validateObservation({ ...base, rawValue: Number.NaN }).ok).toBe(false);
    expect(validateObservation({ ...base, capturedAt: "soon" }).ok).toBe(false);
  });

  it("strips credentials and tracking from source URLs", () => {
    expect(safeSourceUrl("https://user:pw@example.com/p?id=1&key=SECRET&utm_source=x&token=t#frag")).toBe("https://example.com/p?id=1");
    expect(safeSourceUrl("ftp://example.com/x")).toBeNull();
    expect(safeSourceUrl("not a url")).toBeNull();
  });

  it("drops invalid observations inside runConnector (never stored) with a warning", async () => {
    const bad: ExternalConnector<{ q: string }> = {
      id: "gdelt",
      service: "Bad",
      input: { safeParse: (v: unknown) => ({ success: true, data: v }) } as never,
      cacheParams: (i) => ({ q: i.q }),
      check: async () => ({ status: "CONNECTED", detail: "", code: null }),
      fetch: async () => ({ observations: [{ ...normaliseGdelt({ query: "x y z", days: 7, sourceCountry: null }, gdeltBody, NOW.toISOString()).observations[0], metric: "news_demand" }], warnings: [] }),
    };
    const r = await runConnector(bad, { q: "abc" }, { now: NOW });
    expect(r.observations).toEqual([]);
    expect(r.warnings[0]).toMatch(/Dropped an invalid Bad observation/);
  });

  it("dedupe keys: per day for social/news, per rate date for FX, per content for registers", () => {
    const yt = normaliseYoutube({ query: "pet fountain", region: "GB", days: 30 }, ytSearch, ytVideos, NOW.toISOString()).observations[0];
    const later = { ...yt, capturedAt: "2026-10-06T20:00:00Z" };
    const tomorrow = { ...yt, capturedAt: "2026-10-07T08:00:00Z" };
    expect(dedupeKeyFor(yt, { productId: "p" })).toBe(dedupeKeyFor(later, { productId: "p" }));
    expect(dedupeKeyFor(yt, { productId: "p" })).not.toBe(dedupeKeyFor(tomorrow, { productId: "p" }));
    expect(dedupeKeyFor(yt, { productId: "p" })).not.toBe(dedupeKeyFor(yt, { productId: "q" }));
    const fx2 = fxObservation({ base: "USD", quote: "GBP" }, 0.75, "2026-10-05", new Date("2026-10-06T18:00:00Z"));
    expect(dedupeKeyFor(base)).toBe(dedupeKeyFor(fx2));
    const [active] = normaliseCompanyProfile(companyProfileInput.parse({ companyNumber: "01234567" }), chProfile(), NOW);
    const [dissolved] = normaliseCompanyProfile(companyProfileInput.parse({ companyNumber: "01234567" }), chProfile({ company_status: "dissolved" }), NOW);
    expect(dedupeKeyFor(active)).not.toBe(dedupeKeyFor(dissolved));
  });

  it("freshness uses each provider's own stale window", () => {
    const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
    expect(externalFreshness("youtube", ago(1), NOW)).toBe("FRESH");
    expect(externalFreshness("youtube", ago(15), NOW)).toBe("STALE");
    expect(externalFreshness("gdelt", ago(5), NOW)).toBe("AGING");
    expect(externalFreshness("gdelt", ago(8), NOW)).toBe("STALE");
    expect(externalFreshness("companies_house", ago(30), NOW)).toBe("RECENT");
    expect(externalFreshness("fx", null, NOW)).toBe("UNKNOWN");
  });
});

describe("placeholders — never faked as live", () => {
  it("Amazon Creators, Descripio and Pinterest stay OPTIONAL; a key without live access never shows CONNECTED", () => {
    for (const k of ["AMAZON_CREATORS_CREDENTIAL_ID", "AMAZON_CREATORS_CREDENTIAL_SECRET", "AMAZON_ASSOCIATE_TAG", "AMAZON_CREATORS_CLIENT_ID", "AMAZON_CREATORS_CLIENT_SECRET", "AMAZON_PARTNER_TAG", "DESCRIPIO_API_KEY", "PINTEREST_APP_ID", "PINTEREST_APP_SECRET", "PINTEREST_REFRESH_TOKEN", "EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET"]) vi.stubEnv(k, "");
    for (const id of ["amazon_creators", "descripio", "pinterest", "ebay"] as const) expect(placeholderStatus(id).status).toBe("OPTIONAL");
    vi.stubEnv("DESCRIPIO_API_KEY", "descripio-test-key-123");
    expect(placeholderStatus("descripio")).toMatchObject({ status: "OPTIONAL", code: "NOT_IMPLEMENTED" });
    vi.stubEnv("PINTEREST_APP_ID", "1");
    vi.stubEnv("PINTEREST_APP_SECRET", "pin-secret-xyz");
    vi.stubEnv("PINTEREST_REFRESH_TOKEN", "pin-refresh-xyz");
    expect(placeholderStatus("pinterest").status).not.toBe("CONNECTED");
    // the Associates Central names are accepted for the same settings
    vi.stubEnv("AMAZON_CREATORS_CLIENT_ID", "id-x");
    vi.stubEnv("AMAZON_CREATORS_CLIENT_SECRET", "secret-x-123456");
    vi.stubEnv("AMAZON_PARTNER_TAG", "tag-21");
    expect(isConfigured("amazon_creators")).toBe(true);
    expect(placeholderStatus("amazon_creators").status).toBe("OPTIONAL");
  });

  it("third-party review data is labelled THIRD-PARTY and never Amazon-official", () => {
    const o = normaliseThirdPartyReviews({ asin: "B0TEST0001", vendor: "Descripio" }, { averageRating: 4.4, reviewCount: 812, topPositives: ["quiet"], topComplaints: ["filter cost"] }, NOW);
    expect(validateObservation(o).ok).toBe(true);
    expect(o.provenance).toBe("THIRD_PARTY");
    expect(o.provenanceLabel).toMatch(/THIRD-PARTY REVIEW DATA/);
    expect(o.details.notAmazonOfficial).toBe(true);
    expect(o.interpretation).toMatch(/not Amazon-official/i);
    expect(o.metric).not.toMatch(/sales|sold/);
  });
});

describe("secret security", () => {
  it("redacts configured secrets, key/token parameters and Authorization headers", () => {
    const leak = `GET https://www.googleapis.com/youtube/v3/search?q=x&key=${YT_KEY} Authorization: Basic ${Buffer.from(`${CH_KEY}:`).toString("base64")} raw=${CH_KEY} token=abc123`;
    const out = redactSecrets(leak);
    expect(out).not.toContain(YT_KEY);
    expect(out).not.toContain(CH_KEY);
    expect(out).not.toContain(Buffer.from(`${CH_KEY}:`).toString("base64"));
    expect(out).toContain("[redacted]");
    expect(new ExternalError("UNAVAILABLE", `failed for ${YT_KEY}`, "youtube").message).not.toContain(YT_KEY);
  });

  it("credentials are read only by the connectors (and only for their own provider)", () => {
    expect(credentialFor("youtube")).toBe(YT_KEY);
    expect(credentialFor("companies_house")).toBe(CH_KEY);
    vi.stubEnv("YOUTUBE_API_KEY", "   ");
    expect(credentialFor("youtube")).toBeNull();
  });

  it("detects credentials put into NEXT_PUBLIC_ variables (names only, never values)", () => {
    vi.stubEnv("NEXT_PUBLIC_YOUTUBE_API_KEY", "leaked-value-123");
    expect(publicSecretLeaks()).toEqual(["NEXT_PUBLIC_YOUTUBE_API_KEY"]);
    expect(JSON.stringify(publicSecretLeaks())).not.toContain("leaked-value-123");
    expect(publicSecretVariables({ NEXT_PUBLIC_SUPABASE_URL: "https://x", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x", NEXT_PUBLIC_COMPANIES_HOUSE_API_KEY: "k", NEXT_PUBLIC_PINTEREST_APP_SECRET: "s", NEXT_PUBLIC_THEME: "dark", NEXT_PUBLIC_EMPTY_TOKEN: " " })).toEqual(["NEXT_PUBLIC_COMPANIES_HOUSE_API_KEY", "NEXT_PUBLIC_PINTEREST_APP_SECRET"]);
  });

  it("no client component can import server-only external modules, and no external key is referenced as NEXT_PUBLIC_", () => {
    const root = join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n)) files.push(p);
      }
    };
    walk(root);
    const SERVER_ONLY = /from "@\/lib\/(external\/(config|http|cache|connector|registry|connectors\/[a-z-]+)|services\/external\/[a-z-]+)"/;
    const keyNames = Object.values(EXTERNAL_PROVIDERS).flatMap((p) => p.envKeys);
    let clientFiles = 0;
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      if (/^\s*["']use client["']/.test(src)) {
        clientFiles++;
        expect(SERVER_ONLY.test(src), `${f} imports a server-only external module`).toBe(false);
        expect(/process\.env\.(?!NODE_ENV|NEXT_PUBLIC_SUPABASE)/.test(src), `${f} reads a server env var`).toBe(false);
      }
      for (const k of keyNames) expect(src.includes(`NEXT_PUBLIC_${k}`), `${f} references NEXT_PUBLIC_${k}`).toBe(false);
    }
    expect(clientFiles).toBeGreaterThan(20);
    // the server-only modules really are guarded
    for (const m of ["config", "http", "cache", "connector", "registry"]) expect(readFileSync(join(root, "lib/external", `${m}.ts`), "utf8")).toMatch(/^import "server-only";/);
    // the client-safe modules never touch the environment
    for (const m of ["types", "contract", "evidence"]) expect(readFileSync(join(root, "lib/external", `${m}.ts`), "utf8")).not.toMatch(/process\.env/);
  });
});
