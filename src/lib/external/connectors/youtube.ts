import "server-only";
import { z } from "zod";
import { credentialFor } from "../config";
import { safeSourceUrl } from "../contract";
import { checkFromError, clampConfidence, toNumber, toText, type ConnectorContext, type ExternalConnector } from "../connector";
import { ExternalError, externalRequest, type ExternalRequest } from "../http";
import { EXTERNAL_PROVIDERS, SIGNAL_CLASS_LIMITS, type ExternalErrorCode, type ExternalObservation } from "../types";

/**
 * YouTube Data API v3 — SOCIAL-INTEREST evidence only.
 *   search.list (100 quota units) → the most relevant videos published in the window
 *   videos.list  (1 unit)         → their public view / like / comment counts
 * Views, likes, comments and video counts are social interest. They are NEVER sales, demand or
 * sold quantities, and every observation says so. The API key travels only in the request URL
 * to googleapis.com; it is never logged, stored or returned.
 */

const API = "https://www.googleapis.com/youtube/v3";
const SAMPLE = 25;
const META = EXTERNAL_PROVIDERS.youtube;

export const youtubeInput = z.object({
  query: z.string().trim().min(2, "Query is too short").max(120, "Query is too long"),
  region: z.string().regex(/^[A-Z]{2}$/).default("GB"),
  days: z.number().int().min(1).max(90).default(30),
});
export type YoutubeInput = z.infer<typeof youtubeInput>;

interface SearchItem {
  id?: { videoId?: string };
  snippet?: { publishedAt?: string; channelId?: string; channelTitle?: string; title?: string };
}
interface VideoItem {
  id?: string;
  snippet?: { publishedAt?: string; channelId?: string; channelTitle?: string; title?: string };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
}

/** YouTube's error envelope → our codes (quota and rate errors come back as 403). */
export function classifyYoutube(status: number, body: unknown): ExternalErrorCode | null {
  if (status < 400) return null;
  const e = (body as { error?: { errors?: Array<{ reason?: string }>; message?: string } } | null)?.error;
  const reasons = (e?.errors ?? []).map((x) => x.reason ?? "");
  const msg = e?.message ?? "";
  if (reasons.some((r) => ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"].includes(r)) || status === 429) return "RATE_LIMITED";
  if (reasons.includes("keyInvalid") || reasons.includes("keyExpired") || /api key not valid|api key expired/i.test(msg)) return "AUTH_FAILED";
  if (reasons.some((r) => ["accessNotConfigured", "forbidden", "ipRefererBlocked", "keyServiceBlocked"].includes(r))) return "ACCESS_DENIED";
  return null;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** Pure: search + statistics responses → social-interest observations. */
export function normaliseYoutube(input: YoutubeInput, search: unknown, videos: unknown, capturedAt: string): { observations: ExternalObservation[]; warnings: string[] } {
  const warnings: string[] = [];
  const sItems = Array.isArray((search as { items?: unknown })?.items) ? ((search as { items: SearchItem[] }).items) : null;
  if (!sItems) throw new Error("YouTube search response had no items array");
  const totalResults = toNumber((search as { pageInfo?: { totalResults?: unknown } })?.pageInfo?.totalResults);
  const vItems: VideoItem[] = Array.isArray((videos as { items?: unknown })?.items) ? (videos as { items: VideoItem[] }).items : [];
  const byId = new Map(vItems.filter((v) => typeof v.id === "string").map((v) => [v.id as string, v]));
  const ids = [...new Set(sItems.map((i) => i.id?.videoId).filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{6,20}$/.test(x)))];
  const rows = ids.map((id) => {
    const v = byId.get(id);
    const s = sItems.find((i) => i.id?.videoId === id)?.snippet;
    return {
      id,
      title: toText(v?.snippet?.title ?? s?.title, 160),
      channel: toText(v?.snippet?.channelTitle ?? s?.channelTitle, 80),
      channelId: toText(v?.snippet?.channelId ?? s?.channelId, 40),
      publishedAt: toText(v?.snippet?.publishedAt ?? s?.publishedAt, 40),
      views: toNumber(v?.statistics?.viewCount),
      likes: toNumber(v?.statistics?.likeCount),
      comments: toNumber(v?.statistics?.commentCount),
    };
  });
  const withStats = rows.filter((r) => r.views !== null);
  const hiddenLikes = rows.filter((r) => r.likes === null).length;
  const hiddenComments = rows.filter((r) => r.comments === null).length;
  if (rows.length && !withStats.length) warnings.push("YouTube returned the videos but no public statistics.");
  const channels = new Set(rows.map((r) => r.channelId).filter(Boolean)).size;
  const viewSum = withStats.length ? withStats.reduce((a, r) => a + (r.views ?? 0), 0) : null;
  const engagement = withStats.length && rows.some((r) => r.likes !== null || r.comments !== null) ? rows.reduce((a, r) => a + (r.likes ?? 0) + (r.comments ?? 0), 0) : null;
  const searchUrl = safeSourceUrl(`https://www.youtube.com/results?search_query=${encodeURIComponent(input.query)}`);
  const capped = rows.length >= SAMPLE;
  const window = `the last ${input.days} days`;
  const top = [...rows].sort((a, b) => (b.views ?? -1) - (a.views ?? -1)).slice(0, 5).map((r) => ({ title: r.title, channel: r.channel, publishedAt: r.publishedAt, views: r.views, likes: r.likes, comments: r.comments, url: `https://www.youtube.com/watch?v=${r.id}` }));
  const base = {
    provider: "youtube" as const,
    sourceType: META.sourceType,
    signalClass: "social_interest" as const,
    sourceUrl: searchUrl,
    sourceId: null,
    capturedAt,
    observedAt: capturedAt,
    query: input.query,
    region: input.region,
    provenance: META.provenance,
    provenanceLabel: META.provenanceLabel,
  };
  const limit = SIGNAL_CLASS_LIMITS.social_interest;
  const observations: ExternalObservation[] = [
    {
      ...base,
      metric: "recent_video_count",
      metricLabel: `Relevant videos published in ${window}`,
      rawValue: rows.length,
      unit: "count",
      interpretation: `${capped ? "At least " : ""}${rows.length} relevant YouTube video${rows.length === 1 ? "" : "s"} published in ${window} for “${input.query}” (${input.region}; YouTube's relevance sample, capped at ${SAMPLE}) from ${channels} channel${channels === 1 ? "" : "s"}. ${limit}`,
      confidence: clampConfidence(rows.length ? 0.6 : 0.5),
      missingFields: [],
      origin: "observed",
      details: { sampleSize: rows.length, sampleCap: SAMPLE, capped, channels, approxTotalResults: totalResults, approxTotalNote: "YouTube's own rough estimate — not exact", windowDays: input.days, topVideos: top },
    },
  ];
  observations.push({
    ...base,
    metric: "sample_view_count_sum",
    metricLabel: "Public views of the sampled videos (sum)",
    rawValue: viewSum,
    unit: "views",
    interpretation: viewSum === null ? `View counts unavailable for the sampled videos. ${limit}` : `${viewSum.toLocaleString("en-GB")} public views across the ${withStats.length} sampled video${withStats.length === 1 ? "" : "s"} (median ${median(withStats.map((r) => r.views as number))?.toLocaleString("en-GB") ?? "n/a"} per video). Views are attention, not purchases — ${limit}`,
    confidence: clampConfidence(withStats.length ? 0.55 : 0),
    missingFields: viewSum === null ? ["viewCount"] : [],
    origin: "inferred",
    details: { videosWithStats: withStats.length, medianViews: median(withStats.map((r) => r.views as number)) },
  });
  observations.push({
    ...base,
    metric: "sample_engagement_count_sum",
    metricLabel: "Public likes + comments on the sampled videos (sum)",
    rawValue: engagement,
    unit: "interactions",
    interpretation: engagement === null ? `Likes and comments are hidden or unavailable on the sampled videos. ${limit}` : `${engagement.toLocaleString("en-GB")} public likes and comments on the sampled videos${hiddenLikes || hiddenComments ? ` (hidden on ${Math.max(hiddenLikes, hiddenComments)} video${Math.max(hiddenLikes, hiddenComments) === 1 ? "" : "s"})` : ""}. Engagement is discussion, not sales — ${limit}`,
    confidence: clampConfidence(engagement === null ? 0 : 0.45),
    missingFields: [...(hiddenLikes ? [`likeCount (hidden on ${hiddenLikes})`] : []), ...(hiddenComments ? [`commentCount (hidden on ${hiddenComments})`] : [])],
    origin: "inferred",
    details: { hiddenLikes, hiddenComments },
  });
  return { observations, warnings };
}

function key(): string {
  return credentialFor("youtube") ?? "";
}

const req = (url: string): ExternalRequest => ({ provider: "youtube", service: "YouTube", url, timeoutMs: 8_000, retries: 1, classify: classifyYoutube, rateLimitWindowS: 3_600 });

export const youtubeConnector: ExternalConnector<YoutubeInput> = {
  id: "youtube",
  service: "YouTube",
  input: youtubeInput as unknown as z.ZodType<YoutubeInput>,
  cacheParams: (i) => ({ q: i.query, region: i.region, days: i.days }),
  async check(ctx: ConnectorContext) {
    try {
      const u = new URL(`${API}/i18nRegions`);
      u.searchParams.set("part", "snippet");
      u.searchParams.set("hl", "en_GB");
      u.searchParams.set("key", key());
      await externalRequest(req(u.toString()), ctx.deps);
      return { status: "CONNECTED", detail: "YouTube accepted the server key (1 quota unit used for the check).", code: null };
    } catch (err) {
      return checkFromError(err, "YouTube");
    }
  },
  async fetch(input, ctx) {
    const after = new Date(ctx.now.getTime() - input.days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const s = new URL(`${API}/search`);
    for (const [k, v] of Object.entries({ part: "snippet", q: input.query, type: "video", maxResults: String(SAMPLE), order: "relevance", publishedAfter: after, regionCode: input.region, relevanceLanguage: "en", safeSearch: "moderate", key: key() })) s.searchParams.set(k, v);
    const search = await externalRequest(req(s.toString()), ctx.deps);
    const ids = ((search.data as { items?: SearchItem[] })?.items ?? []).map((i) => i.id?.videoId).filter((x): x is string => typeof x === "string").slice(0, SAMPLE);
    let videos: unknown = { items: [] };
    if (ids.length) {
      const v = new URL(`${API}/videos`);
      for (const [k, val] of Object.entries({ part: "snippet,statistics", id: ids.join(","), maxResults: String(SAMPLE), key: key() })) v.searchParams.set(k, val);
      videos = (await externalRequest(req(v.toString()), ctx.deps)).data;
    }
    try {
      return normaliseYoutube(input, search.data, videos, ctx.now.toISOString());
    } catch {
      throw new ExternalError("BAD_RESPONSE", "YouTube returned a response Arbitra couldn't read.", "youtube");
    }
  },
};
