/**
 * Mobile / LAN sign-in check (bugfix/mobile-lan-auth).
 *
 * Run against `next dev` — the bug only exists there: Next.js 16's dev server refused the HMR
 * connection from any host but localhost, so a phone opening http://<mac-lan-ip>:3000 got HTML
 * that never hydrated, and the sign-in form did nothing (or leaked the password into the URL).
 *
 *   BASE_PORT=3000 LAN_HOST=192.168.1.20 node tests/e2e/lan-login.mjs        # a real LAN address
 *   BASE_PORT=3005 node tests/e2e/lan-login.mjs                             # default: arbitra-lan.test → 127.0.0.1
 *
 * With the default mapped host, start the dev server with DEV_ALLOWED_ORIGINS=arbitra-lan.test
 * (a real private LAN address of the machine is allowed automatically).
 * Auth: E2E_EMAIL / E2E_PASSWORD (an existing confirmed account, e.g. Supabase mode), otherwise a
 * local-mode account is created through /api/auth/signup.
 */
const PW = process.env.PLAYWRIGHT_MODULE || "playwright";
const { chromium } = await import(PW);
const http = await import("node:http");

const PORT = process.env.BASE_PORT || "3000";
const LAN_HOST = process.env.LAN_HOST || "arbitra-lan.test";
const BLOCKED_HOST = process.env.BLOCKED_HOST || "not-allowed.test";
const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(LAN_HOST);
const results = [];
const step = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

let email = process.env.E2E_EMAIL;
let password = process.env.E2E_PASSWORD;
if (!email || !password) {
  email = `lan-${Date.now()}@example.com`;
  password = "lan-check-Passw0rd";
  const r = await fetch(`http://127.0.0.1:${PORT}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  step("create local test account", r.ok, `HTTP ${r.status}`);
}

// Chromium on Linux picks up *_PROXY variables; the check must talk to the dev server directly.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/_proxy$/i.test(k)));
const args = ["--no-proxy-server", ...(isIp ? [] : [`--host-resolver-rules=MAP ${LAN_HOST} 127.0.0.1, MAP ${BLOCKED_HOST} 127.0.0.1`])];
const browser = await chromium.launch({ args, env });
const hasSession = (cookies) => cookies.some((c) => c.name === "arbitra_session" || c.name.startsWith("sb-"));

async function signIn(host, label) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const seen = [];
  page.on("request", (rq) => seen.push(rq.url()));
  await page.goto(`http://${host}:${PORT}/login`, { waitUntil: "load" });
  await page.waitForFunction(() => {
    const f = document.querySelector("form");
    return Boolean(f && Object.keys(f).some((k) => k.startsWith("__react")));
  }, null, { timeout: 30_000 }).then(() => step(`${label}: sign-in page hydrates`, true), () => step(`${label}: sign-in page hydrates`, false, "React never attached to the form"));
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("form button[type=submit]");
  const reached = await page.waitForURL(/\/dashboard/, { timeout: 30_000 }).then(() => true, () => false);
  step(`${label}: sign-in reaches the dashboard`, reached, page.url().replace(/password=[^&]*/g, "password=***"));
  step(`${label}: session cookie stored`, hasSession(await ctx.cookies()));
  await page.goto(`http://${host}:${PORT}/dashboard`, { waitUntil: "load" });
  step(`${label}: server reads the session after reload`, /\/dashboard/.test(page.url()), page.url());
  step(`${label}: password never in a URL`, !seen.some((u) => u.includes(encodeURIComponent(password)) || u.includes(password)));
  await ctx.close();
}

await signIn("localhost", "localhost");
await signIn(LAN_HOST, `LAN host ${LAN_HOST}`);

// Without JavaScript the form must POST — credentials never go into the URL.
{
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  const urls = [];
  page.on("request", (rq) => urls.push(`${rq.method()} ${rq.url()}`));
  await page.goto(`http://${LAN_HOST}:${PORT}/login`);
  await page.fill("#email", email);
  await page.fill("#password", password);
  await Promise.all([page.waitForLoadState("load"), page.click("form button[type=submit]")]);
  step("no-JS submit uses POST, password not in URL", urls.some((u) => u.startsWith("POST ")) && !urls.some((u) => u.includes(encodeURIComponent(password)) || u.includes(password)));
  await ctx.close();
}
await browser.close();

// Security unchanged: an origin that isn't this machine / not listed is still refused.
function upgrade(originHost) {
  return new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port: Number(PORT), path: "/_next/hmr?id=lan-check", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", Origin: `http://${originHost}:${PORT}`, Host: `${originHost}:${PORT}` } });
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on("response", (res) => resolve(res.statusCode));
    req.on("error", () => resolve("refused"));
    req.setTimeout(5000, () => {
      req.destroy();
      resolve("timeout");
    });
    req.end();
  });
}
const allowed = await upgrade(LAN_HOST);
const blocked = await upgrade(BLOCKED_HOST);
step(`dev HMR accepts the LAN host (${LAN_HOST})`, allowed === 101, String(allowed));
step(`dev HMR still refuses an unlisted host (${BLOCKED_HOST})`, blocked !== 101, String(blocked));

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
