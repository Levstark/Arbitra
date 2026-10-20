/**
 * Web Share Target (installed PWA on a phone): another app shares a page to Arbitra as
 * `/share?title=…&text=…&url=…`. Many apps put the link in `text`, so the first http(s) link in
 * url → text → title is used. Pure; nothing is fetched here.
 */
export type SharedTarget = { kind: "product"; url: string } | { kind: "text"; text: string } | { kind: "empty" };

const URL_RE = /https?:\/\/[^\s<>"'`]+/i;

function firstUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  const m = value.match(URL_RE);
  if (!m) return null;
  // trailing punctuation from sentences ("see https://…/item.")
  const raw = m[0].replace(/[),.;:!?]+$/, "");
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return raw.length <= 2048 ? u.toString() : null;
  } catch {
    return null;
  }
}

export function sharedTarget(p: { title?: string | null; text?: string | null; url?: string | null }): SharedTarget {
  const url = firstUrl(p.url) ?? firstUrl(p.text) ?? firstUrl(p.title);
  if (url) return { kind: "product", url };
  const text = [p.title, p.text].filter((x): x is string => Boolean(x && x.trim())).join(" — ").trim().slice(0, 500);
  return text ? { kind: "text", text } : { kind: "empty" };
}
