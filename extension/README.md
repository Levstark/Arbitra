# Arbitra Companion (Chrome / Chromium, Manifest V3)

Capture the product page you're looking at into your own Arbitra app — **only when you click the button**.

## Install (development)
1. Start Arbitra (`npm run dev`, http://localhost:3000) and sign in.
2. In Arbitra open **Browser Companion** (sidebar) → **Create capture token**. Copy the token (it's shown once).
3. In Chrome open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose this `extension/` folder.
4. Click the Arbitra button in the toolbar → paste the token → **TEST & SAVE**.
5. Open an Amazon product page (or any shop / eBay listing / Google Trends page) and click the button again.

## What it does
- Reads the page you are viewing with a page adapter (Amazon product pages, eBay listings, Google Trends, and a generic adapter for any shop that publishes product data), shows what it found, what it **inferred**, and what is **missing**. Everything is editable before sending; edited values are marked **USER SUPPLIED**.
- **SAVE OBSERVATION** sends one capture to Arbitra. **ANALYSE IN ARBITRA**, **ADD TO WATCHLIST** and **COMPARE** save (if needed) and open Arbitra. **CANCEL** closes the popup.

## Permissions — and what it never does
| Permission | Why |
|---|---|
| `activeTab` | Read the current tab, only after you click the button. |
| `scripting` | Run the page adapter in that tab (it returns a draft; it can't send anything). |
| `storage` | Remember your Arbitra address and capture token on this computer. |
| host `http://localhost:3000` | Send captures to your local Arbitra. A different Arbitra address is requested only when you enter it. |

- No background script, no content scripts, no browsing history, no cookies, no monitoring.
- Checkout, basket, sign-in, account, order and payment pages are refused; delivery addresses, postcodes, emails and phone numbers are stripped; form fields are never read; reviewer names are never captured (review excerpts are opt-in).
- Nothing is clicked, no navigation, no purchasing, no CAPTCHA handling. Captured data is labelled **DIRECTLY OBSERVED** — never as official marketplace API data.
- The token can only send captures; revoke it anytime in Arbitra.

## Rebuild after changing `extension/src` or the adapters
```bash
node scripts/build-companion.mjs        # writes extension/build/*.js
node scripts/build-companion.mjs --check  # CI/tests: fails if the build is stale
```
