import fs from "node:fs";
import path from "node:path";

/** Load a synthetic eBay fixture (tests/fixtures/ebay/*.json). */
export function fixture<T = unknown>(name: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "tests", "fixtures", "ebay", name), "utf8")) as T;
}

export interface RecordedCall {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

type Handler = (call: RecordedCall) => Response | Promise<Response>;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/**
 * A fetch stand-in that routes by "METHOD /path" (first match wins; handlers can be queued so a path
 * answers differently on successive calls) and records every request for assertions.
 */
export function mockFetch(routes: Record<string, Handler | Handler[]>) {
  const calls: RecordedCall[] = [];
  const queues = new Map(Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const call: RecordedCall = { url, method, headers, body: typeof init?.body === "string" ? init.body : null };
    calls.push(call);
    for (const [key, h] of queues) {
      const [m, p] = key.split(" ");
      if (m !== method || !(url.pathname === p || (p.endsWith("*") && url.pathname.startsWith(p.slice(0, -1))))) continue;
      if (Array.isArray(h)) {
        const next = h.length > 1 ? h.shift()! : h[0];
        return next(call);
      }
      return h(call);
    }
    throw new Error(`mockFetch: no route for ${method} ${url.pathname}`);
  }) as typeof fetch;
  return { fetch: fn, calls, count: (pathPrefix: string) => calls.filter((c) => c.url.pathname.startsWith(pathPrefix)).length };
}

export const TOKEN_PATH = "POST /identity/v1/oauth2/token";
export const SEARCH_PATH = "GET /buy/browse/v1/item_summary/search";
export const noSleep = async () => {};
