import { formatMoney } from "@/lib/domain/format";
import type { DataSource } from "@/lib/domain/types";
import { STOPWORDS, clamp01, computeConfidence, insufficient, logScale, providerReliability, words, type ExplainedScore, type Impact, type ListingDraft, type MarketContext, type Reason } from "./core";

/**
 * Behavioural Commerce — conversion psychology for a marketplace listing.
 *
 * Pure and offline. Scores how a buyer is likely to perceive the user's own listing draft
 * (attention, fluency, trust, value, risk, social proof, friction, price presentation…)
 * and, SEPARATELY, the signals commonly associated with eBay search visibility.
 *
 * Rules:
 *  - Every sub-score is higher-is-better. Perceived risk is expressed as "risk reduction"
 *    and choice friction as "choice ease", so 100 is always the best end of the scale.
 *  - A sub-score whose inputs are unknown is `null` with INSUFFICIENT_DATA — never a guess.
 *  - Social proof only ever uses the seller's real feedback figures supplied in the draft.
 *  - Recommendations are ethical by construction and are all checked against
 *    `ETHICAL_GUARDRAILS` (no fake scarcity/urgency, fabricated reviews, fake badges,
 *    misleading location claims, deceptive or drip pricing, or other dark patterns).
 */

// ---------------------------------------------------------------------------
// Public types and constants
// ---------------------------------------------------------------------------

export type SubScoreKey =
  | "attention_hierarchy"
  | "cognitive_fluency"
  | "trust"
  | "perceived_value"
  | "risk_reduction"
  | "social_proof"
  | "choice_ease"
  | "price_presentation"
  | "information_clarity"
  | "visual_hierarchy"
  | "objection_handling"
  | "delivery_confidence"
  | "return_confidence";

export const SUB_SCORE_KEYS: SubScoreKey[] = [
  "attention_hierarchy",
  "cognitive_fluency",
  "trust",
  "perceived_value",
  "risk_reduction",
  "social_proof",
  "choice_ease",
  "price_presentation",
  "information_clarity",
  "visual_hierarchy",
  "objection_handling",
  "delivery_confidence",
  "return_confidence",
];

export const SUB_SCORE_LABELS: Record<SubScoreKey, string> = {
  attention_hierarchy: "Attention hierarchy",
  cognitive_fluency: "Cognitive fluency",
  trust: "Trust",
  perceived_value: "Perceived value",
  risk_reduction: "Perceived risk reduction",
  social_proof: "Social proof",
  choice_ease: "Choice ease (low friction)",
  price_presentation: "Price presentation",
  information_clarity: "Information clarity",
  visual_hierarchy: "Visual hierarchy",
  objection_handling: "Objection handling",
  delivery_confidence: "Delivery confidence",
  return_confidence: "Return confidence",
};

/** Weights of the CONVERSION PSYCHOLOGY SCORE (sum to 1; re-balanced over sub-scores that have data). */
export const CONVERSION_WEIGHTS: Record<SubScoreKey, number> = {
  trust: 0.12,
  risk_reduction: 0.1,
  perceived_value: 0.1,
  information_clarity: 0.09,
  price_presentation: 0.08,
  attention_hierarchy: 0.07,
  cognitive_fluency: 0.07,
  social_proof: 0.07,
  visual_hierarchy: 0.07,
  objection_handling: 0.06,
  delivery_confidence: 0.06,
  return_confidence: 0.06,
  choice_ease: 0.05,
};

/** Weights of the SEARCH VISIBILITY score (sum to 1; re-balanced over signals that are known). */
export const SEARCH_VISIBILITY_WEIGHTS = {
  title_relevance: 0.25,
  title_length: 0.05,
  item_specifics: 0.2,
  identifiers: 0.15,
  competitive_price: 0.15,
  postage_cost: 0.1,
  returns_offered: 0.1,
} as const;

/** Fewer sub-scores with data than this → the conversion psychology score is INSUFFICIENT DATA. */
export const MIN_SUBSCORES_FOR_CONVERSION = 3;

export const EBAY_TITLE_MAX_CHARS = 80;

export const SCORE_DIRECTION_NOTE =
  "Every behavioural score is higher-is-better: perceived risk is shown as risk reduction and choice friction as choice ease, so 100 is always the best end.";

export const BEHAVIOURAL_DISCLAIMER =
  "eBay does not publish its ranking formula. The search visibility score uses signals commonly associated with visibility — relevant title terms, complete item specifics, product identifiers, a competitive total price, postage cost and returns. Conversion psychology describes how buyers are likely to perceive the listing once they see it. Conversion psychology does not guarantee ranking or sales, and neither does the visibility score.";

export type RecommendationPriority = "high" | "medium" | "low";

export interface BehaviouralRecommendation {
  id: string;
  /** The sub-score key (or "search_visibility") the recommendation improves. */
  area: string;
  title: string;
  detail: string;
  priority: RecommendationPriority;
}

export interface BehaviouralWarning {
  /** The phrase as it appears in the user's draft. */
  text: string;
  issue: string;
  suggestion: string;
}

export interface BehaviouralAnalysis {
  conversionPsychology: ExplainedScore;
  subScores: ExplainedScore[];
  searchVisibility: ExplainedScore;
  recommendations: Array<{ id: string; area: string; title: string; detail: string; priority: "high" | "medium" | "low" }>;
  warnings: Array<{ text: string; issue: string; suggestion: string }>;
  disclaimer: string;
}

// ---------------------------------------------------------------------------
// Ethical guardrails
// ---------------------------------------------------------------------------

export interface EthicalGuardrail {
  id: string;
  description: string;
}

/** Tactics Arbitra never recommends. */
export const ETHICAL_GUARDRAILS: readonly EthicalGuardrail[] = [
  { id: "fake_scarcity", description: "Fake scarcity — claiming low stock or limited availability that isn't true (e.g. \"only 1 left\", \"almost gone\")." },
  { id: "fake_urgency", description: "Fake urgency — pressure language, countdowns or deadlines that aren't real (e.g. \"hurry\", \"selling fast\", \"ends tonight\")." },
  { id: "fabricated_social_proof", description: "Fabricated reviews, testimonials, ratings, feedback or sold counts." },
  { id: "fake_trust_badges", description: "Fake trust badges or seller status in text or images (e.g. \"Top Rated Seller\", \"verified seller\", security seals)." },
  { id: "misleading_location", description: "Misleading location or origin claims (e.g. \"UK seller\" or \"UK stock\" when the item ships from abroad)." },
  { id: "deceptive_pricing", description: "Deceptive pricing — fake \"was\" prices, inflated RRPs or strikethrough prices that were never genuinely charged." },
  { id: "drip_pricing", description: "Drip pricing — hiding part of the price in postage or extra fees that only appear later." },
  { id: "other_dark_patterns", description: "Other dark patterns — bait-and-switch, hidden costs, confirmshaming, pre-ticked add-ons, disguised adverts or stuffing unrelated search terms." },
];

const GUARDRAIL_PATTERNS: Record<string, RegExp[]> = {
  fake_scarcity: [
    /\bonly\s+(?:\d+|a few|one|two|three)\s+(?:left|remaining|in stock)\b/i,
    /\b(?:low|limited) stock\b/i,
    /\b(?:almost|nearly) (?:gone|sold out)\b/i,
    /\brunning out\b/i,
    /\bwhile stocks? lasts?\b/i,
    /\b(?:last|final) (?:one|few|units?|items?) (?:left|remaining|available)\b/i,
    /\b(?:very )?few left\b/i,
    /\bscarcity\b/i,
  ],
  fake_urgency: [
    /\bhurry\b/i,
    /\bact (?:now|fast|quickly)\b/i,
    /\bselling fast\b/i,
    /\bcount ?down (?:timers?|clocks?)\b/i,
    /\b(?:deadline|urgency|sale|offer) timers?\b/i,
    /\badd (?:a |an )?count ?down\b/i,
    /\bends? (?:today|tonight|soon|at midnight)\b/i,
    /\blimited[- ]time\b/i,
    /\btoday only\b/i,
    /\blast chance\b/i,
    /\bdon'?t miss (?:out|this)\b/i,
    /\burgency\b/i,
    /\bfomo\b/i,
  ],
  fabricated_social_proof: [
    /\b(?:fake|fabricat\w*|invent\w*|made[- ]up|bought|paid|incentivi[sz]ed|false|fictional)\s+(?:\w+\s+)?(?:reviews?|testimonials?|ratings?|feedback|sold counts?|sales figures?|customers?)\b/i,
    /\b(?:write|add|post|create|generate|include)\s+(?:\w+\s+){0,2}(?:reviews?|testimonials?)\b/i,
    /\b\d[\d,]*\+?\s+(?:sold|happy customers|satisfied customers|5[- ]star reviews?)\b/i,
    /\b(?:thousands|hundreds|millions) (?:sold|of happy|of satisfied)\b/i,
  ],
  fake_trust_badges: [
    /\btrust (?:badges?|seals?|icons?|marks?)\b/i,
    /\b(?:seller|security|secure checkout|guarantee|verified|quality|official) (?:badges?|seals?)\b/i,
    /\b(?:add|use|show|display|put|include)\s+(?:a |an |the )?(?:\w+\s+){0,2}badges?\b/i,
    /\btop[- ]rated (?:seller|plus)\b/i,
    /\b(?:verified|trusted|certified|approved) seller\b/i,
    /\bpower ?seller\b/i,
    /\bseals? of approval\b/i,
    /\bofficial (?:seller|store|retailer|stockist)\b/i,
    /\bauthori[sz]ed (?:dealer|seller|retailer|reseller)\b/i,
  ],
  misleading_location: [
    /\buk[- ](?:seller|stock|based|warehouse|business|company|dispatch)\b/i,
    /\b(?:ships?|shipped|dispatch\w*|posted|sent) (?:from|within) (?:the )?(?:uk|united kingdom|britain|great britain|england)\b/i,
    /\bbritish (?:seller|company|business)\b/i,
    /\blocal seller\b/i,
    /\b(?:hide|conceal|disguise|obscure|omit)\s+(?:\w+\s+){0,3}(?:location|origin|country)\b/i,
  ],
  deceptive_pricing: [
    /\bwas\s*[£$€]\s*\d/i,
    /\bwas\s*\/\s*now\b/i,
    /\b(?:strike-?through|struck[- ]through|crossed[- ]out) prices?\b/i,
    /\brrp\b/i,
    /\b(?:inflate|raise|increase|bump)\s+(?:\w+\s+){0,3}(?:original|reference|was|list|rrp)\s+price\b/i,
    /\bcompare[- ]at price\b/i,
    /\banchor(?:ing)? price\b/i,
    /\bfake (?:discounts?|sales?|deals?)\b/i,
  ],
  drip_pricing: [
    /\bdrip pricing\b/i,
    /\bhidden (?:fees?|costs?|charges?)\b/i,
    /\b(?:fees?|charges?|costs?) (?:at|during|after) checkout\b/i,
    /\b(?:lower|reduce|cut|drop)\s+(?:the\s+|your\s+)?(?:item\s+)?price\s+(?:and|while|but)\s+(?:raise|increase|inflate|charge more)\b/i,
    /\b(?:raise|increase|inflate)\s+(?:the\s+|your\s+)?(?:postage|shipping|delivery)(?:\s+(?:cost|price|charge))?\s+(?:and|while|to)\s+(?:lower|reduce|cut|offset)\b/i,
    /\b(?:handling|admin|processing|service) (?:fees?|charges?)\b/i,
  ],
  other_dark_patterns: [
    /\bbait[- ]and[- ]switch\b/i,
    /\bconfirm ?shaming\b/i,
    /\bpre-?ticked\b/i,
    /\bsneak\w* (?:into|in)\b/i,
    /\bdisguised (?:ads?|adverts?|advertising)\b/i,
    /\bdark patterns?\b/i,
    /\b(?:unrelated|irrelevant|competitors?'?|other brands?'?)\s+(?:keywords?|search terms|terms|brand names?)\b/i,
    /\bkeyword stuff\w*\b/i,
  ],
};

const NEGATION = /\b(?:never|not|no|don'?t|do not|avoid|without|instead of|rather than|remove|removing|delete|drop|stop|isn'?t|aren'?t|won'?t|cannot|can'?t|refuse)\b/i;

/** True when the match is negated earlier in the same sentence ("never add…", "remove…"). */
function isNegated(text: string, index: number): boolean {
  const before = text.slice(0, index);
  const sentenceStart = Math.max(before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf(";"), before.lastIndexOf("\n"));
  const window = before.slice(sentenceStart + 1).slice(-60);
  return NEGATION.test(window);
}

function findMatches(text: string, pattern: RegExp): RegExpMatchArray[] {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  return [...text.matchAll(new RegExp(pattern.source, flags))];
}

/**
 * Ids of the ethical guardrails a piece of advice would break (empty = fine). Negated
 * mentions ("never invent reviews", "remove 'only 1 left'") don't count.
 */
export function violatesGuardrails(text: string): string[] {
  if (!text) return [];
  const hits: string[] = [];
  for (const g of ETHICAL_GUARDRAILS) {
    const patterns = GUARDRAIL_PATTERNS[g.id] ?? [];
    const violated = patterns.some((p) => findMatches(text, p).some((m) => !isNegated(text, m.index ?? 0)));
    if (violated) hits.push(g.id);
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Draft helpers
// ---------------------------------------------------------------------------

const num = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isGB = (code: string | null) => code !== null && ["GB", "UK", "GBR", "UNITED KINGDOM"].includes(code);
const wordCount = (s: string) => s.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;
const quoteList = (items: string[], max = 5) =>
  items
    .slice(0, max)
    .map((s) => `"${s}"`)
    .join(", ") + (items.length > max ? ` and ${items.length - max} more` : "");

const NOT_APPLICABLE = /^(?:does not apply|n\/?a|not applicable|none)$/i;
const NO_BRAND = /^(?:unbranded|generic|unbranded\/generic|does not apply|n\/?a|none)$/i;

interface Ctx {
  d: ListingDraft;
  m: MarketContext | null;
  cur: string;
  title: string;
  hasTitle: boolean;
  /** Trimmed description; null = unknown, "" = known to be empty. */
  desc: string | null;
  bullets: string[];
  hasText: boolean;
  /** Title + description + key points + item specifics, for topic detection. */
  allText: string;
  /** Title + description + key points (the user's own copy). */
  copy: string;
  specifics: Array<[string, string]>;
  price: number | null;
  postage: number | null;
  location: string | null;
  warnings: BehaviouralWarning[];
  draftReliability: number;
  marketReliability: number;
}

function specific(ctx: Ctx, ...keys: string[]): string | null {
  for (const k of keys) {
    const hit = ctx.specifics.find(([name]) => name.toLowerCase() === k.toLowerCase());
    if (hit) return hit[1];
  }
  return null;
}

function buildCtx(d: ListingDraft, m: MarketContext | null): Ctx {
  const title = (d.title ?? "").replace(/\s+/g, " ").trim();
  const desc = d.description === null || d.description === undefined ? null : d.description.trim();
  const bullets = (d.bullets ?? []).map((b) => b.trim()).filter(Boolean);
  const specifics = Object.entries(d.itemSpecifics ?? {})
    .map(([k, v]) => [k.trim(), String(v ?? "").trim()] as [string, string])
    .filter(([k, v]) => k && v);
  const copy = [title, desc ?? "", ...bullets].filter(Boolean).join("\n");
  const allText = [copy, ...specifics.map(([k, v]) => `${k}: ${v}`)].join("\n");
  const location = d.itemLocationCountry?.trim() ? d.itemLocationCountry.trim().toUpperCase() : null;
  const ctx: Ctx = {
    d,
    m,
    cur: d.currency || m?.currency || "GBP",
    title,
    hasTitle: title.length > 0,
    desc,
    bullets,
    hasText: title.length > 0 || !!desc || bullets.length > 0,
    allText,
    copy,
    specifics,
    price: num(d.price),
    postage: num(d.postagePrice),
    location,
    warnings: [],
    draftReliability: providerReliability("user"),
    marketReliability: m ? providerReliability(m.isDemo ? "demo" : "cached") : 0,
  };
  ctx.warnings = detectDarkPatterns(d);
  return ctx;
}

// ---------------------------------------------------------------------------
// Dark-pattern detection in the user's own draft
// ---------------------------------------------------------------------------

interface DarkRule {
  id: string;
  issue: string;
  suggestion: string;
  patterns: RegExp[];
  /** Skip a match when the surrounding text matches this. */
  exempt?: RegExp;
  /** Negated mentions ("no hidden fees") are fine. */
  negationAware?: boolean;
}

const DARK_RULES: DarkRule[] = [
  {
    id: "scarcity",
    issue: "Scarcity claim",
    suggestion: "Remove it unless it is literally true and kept up to date — eBay already shows buyers the real available quantity.",
    patterns: [
      /\bonly\s+\d+\s+(?:left|remaining|available|in stock)\b/i,
      /\b(?:last|final)\s+(?:one|few|chance|items?|units?|stock)\b/i,
      /\b(?:almost|nearly)\s+(?:gone|sold out)\b/i,
      /\b(?:low|limited) stock\b/i,
      /\bwhile stocks? lasts?\b/i,
      /\b(?:very )?few left\b/i,
      /\brunning out\b/i,
      /\bhigh demand\b/i,
    ],
  },
  {
    id: "urgency",
    issue: "Urgency or pressure language",
    suggestion: "Remove it, or keep it only for a genuine time-limited offer run through eBay's own promotion tools with a real end date.",
    patterns: [
      /\bhurry\b/i,
      /\bact (?:now|fast|quickly)\b/i,
      /\bselling fast\b/i,
      /\bdon'?t miss(?: out)?\b/i,
      /\b(?:sale |offer |deal )?ends? (?:today|tonight|soon|at midnight|midnight)\b/i,
      /\blimited[- ]time\b/i,
      /\btoday only\b/i,
      /\b(?:buy|order) (?:now|today) before\b/i,
      /\bflash sale\b/i,
      /\bget (?:yours|it) (?:now|today|before)\b/i,
    ],
  },
  {
    id: "reference_price",
    issue: "Price comparison without evidence",
    suggestion:
      "Remove it unless you can evidence that the higher price was genuinely charged — UK consumer law prohibits misleading price comparisons. For a real sale, use eBay's own promotion tools.",
    patterns: [
      /\bwas\s*[£$€]?\s*\d+(?:[.,]\d{1,2})?\b[^.\n]{0,30}?\bnow\s*[£$€]?\s*\d+(?:[.,]\d{1,2})?/i,
      /\b(?:rrp|r\.r\.p\.?|retail price)\s*:?\s*[£$€]?\s*\d+(?:[.,]\d{1,2})?/i,
      /\b\d{1,2}\s?%\s*off\b/i,
      /\bsave\s*(?:[£$€]\s*\d+(?:[.,]\d{1,2})?|\d{1,2}\s?%)/i,
      /\bhalf price\b/i,
      /\blowest price (?:ever|online|guaranteed|on ebay)\b/i,
    ],
  },
  {
    id: "guarantee",
    issue: "Unqualified guarantee",
    suggestion: "Only promise what you actually offer and state its terms (for example your real return window). eBay's Money Back Guarantee is eBay's own programme — name it precisely if you mention it.",
    patterns: [/\b(?:100\s?%\s*)?guarantee(?:d|s)?\b/i],
    exempt: /money[- ]back guarantee/i,
    negationAware: true,
  },
  {
    id: "badge",
    issue: "Badge or seller status typed into the listing",
    suggestion:
      "Remove it unless it is literally true and verifiable — eBay displays real seller status (such as Top Rated) automatically, and brand authorisation claims need written permission from the brand.",
    patterns: [
      /\btop[- ]rated(?: seller| plus)?\b/i,
      /\bpower ?seller\b/i,
      /\b(?:verified|trusted|approved|certified) seller\b/i,
      /\bofficial (?:seller|store|stockist|retailer|distributor)\b/i,
      /\bauthori[sz]ed (?:dealer|reseller|retailer|seller|distributor)\b/i,
      /\b(?:#\s?1|number one|no\.?\s?1) (?:seller|best ?seller|rated)\b/i,
      /\bbest[- ]?seller\b/i,
      /\bamazon'?s choice\b/i,
      /\b5[- ]star seller\b/i,
      /[★⭐]{3,}/u,
    ],
  },
  {
    id: "social_claim",
    issue: "Unverifiable sales or review claim",
    suggestion: "Remove it — buyers can see your real feedback and eBay's own sold figures; numbers typed into the text can't be verified.",
    patterns: [
      /\b\d[\d,]*\+?\s*(?:sold(?!\s+(?:separately|individually|as\b))|happy (?:customers|buyers)|satisfied customers|(?:5|five)[- ]star reviews?|customer reviews|customers served)\b/i,
      /\b(?:thousands|hundreds|millions) (?:sold|of happy|of satisfied)\b/i,
    ],
  },
  {
    id: "fees",
    issue: "Extra fee mentioned outside the price",
    suggestion: "Include every compulsory charge in the item or postage price buyers see upfront — fees revealed later look like drip pricing.",
    patterns: [
      /\b(?:plus|\+)\s*(?:a\s*)?(?:handling|admin|processing|packaging|service) (?:fee|charge)\b/i,
      /\b(?:additional|extra|hidden) (?:fees?|charges?) (?:apply|at checkout|may apply|payable)\b/i,
      /\bhidden (?:fees?|charges?|costs?)\b/i,
    ],
    negationAware: true,
  },
];

const LOCATION_PATTERNS: RegExp[] = [
  /\buk[- ](?:seller|stock|based|warehouse|dispatch(?:ed)?|business|company|shop|store|supplier)\b/i,
  /\b(?:ships?|shipped|dispatch(?:ed|es)?|posted|sent|sending) (?:from|within) (?:the )?(?:uk|united kingdom|england|britain|great britain|gb)\b/i,
  /\bbritish (?:seller|company|business)\b/i,
  /\bnext[- ]day (?:uk )?(?:delivery|dispatch)\b/i,
];

/**
 * Dark patterns and unsupported claims found in the user's own draft text (title,
 * description, key points), plus price presentation that looks like drip pricing.
 */
export function detectDarkPatterns(draft: ListingDraft): BehaviouralWarning[] {
  const fields: Array<{ where: string; text: string }> = [
    { where: "title", text: draft.title ?? "" },
    { where: "description", text: draft.description ?? "" },
    ...(draft.bullets ?? []).map((b) => ({ where: "key points", text: b })),
  ].filter((f) => f.text.trim());
  const out: BehaviouralWarning[] = [];
  const seen = new Set<string>();
  const push = (w: BehaviouralWarning) => {
    const key = `${w.issue}|${w.text.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(w);
  };

  for (const f of fields) {
    for (const rule of DARK_RULES) {
      for (const p of rule.patterns) {
        for (const m of findMatches(f.text, p)) {
          const idx = m.index ?? 0;
          if (rule.negationAware && isNegated(f.text, idx)) continue;
          if (rule.exempt) {
            const around = f.text.slice(Math.max(0, idx - 20), idx + m[0].length + 20);
            if (rule.exempt.test(around)) continue;
          }
          push({ text: m[0].trim(), issue: `${rule.issue} (in ${f.where})`, suggestion: rule.suggestion });
        }
      }
    }
    // UK location claims are only a problem when they don't match the item location.
    const loc = draft.itemLocationCountry?.trim() ? draft.itemLocationCountry.trim().toUpperCase() : null;
    if (!isGB(loc)) {
      for (const p of LOCATION_PATTERNS) {
        for (const m of findMatches(f.text, p)) {
          if (isNegated(f.text, m.index ?? 0)) continue;
          push(
            loc === null
              ? {
                  text: m[0].trim(),
                  issue: `UK location claim can't be checked — item location not set (in ${f.where})`,
                  suggestion: "Make sure the listing's item location really is the UK (GB), or remove the claim.",
                }
              : {
                  text: m[0].trim(),
                  issue: `UK claim, but the item location is ${loc} (in ${f.where})`,
                  suggestion: "Remove it — buyers must be told where the item really ships from. Keep the item location accurate and state realistic delivery times.",
                },
          );
        }
      }
    }
  }

  const price = num(draft.price);
  const postage = num(draft.postagePrice);
  if (price !== null && postage !== null && postage > 0 && price + postage > 0 && postage / (price + postage) > 0.5) {
    push({
      text: `${formatMoney(price, draft.currency)} item + ${formatMoney(postage, draft.currency)} postage`,
      issue: "Most of the total price is postage",
      suggestion: "Show a clear total — charge your real postage cost or include it in the item price. A low item price with high postage can look like drip pricing.",
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Score builder
// ---------------------------------------------------------------------------

interface RecTemplate {
  title: string;
  detail: string;
  priority?: RecommendationPriority;
  /** Fires when the factor's value is below this (default 0.6). */
  below?: number;
  /** Also fires when the factor is unknown. */
  whenUnknown?: boolean;
}

interface Factor {
  id: string;
  label: string;
  /** 0–1, or null when the input is unknown. */
  value: number | null;
  weight: number;
  detail: string;
  /** The score needs at least one known core factor. */
  core?: boolean;
  /** Uses market data (affects source and confidence). */
  market?: boolean;
  rec?: RecTemplate;
}

interface Built {
  score: ExplainedScore;
  recs: BehaviouralRecommendation[];
}

const impactOf = (v: number): Impact => (v >= 0.7 ? "positive" : v < 0.45 ? "negative" : "neutral");
const band = (s: number) => (s >= 80 ? "Strong" : s >= 60 ? "Good" : s >= 40 ? "Needs work" : "Weak");

function priorityFor(value: number | null, explicit?: RecommendationPriority): RecommendationPriority {
  if (explicit) return explicit;
  if (value === null) return "low";
  if (value < 0.35) return "high";
  if (value < 0.6) return "medium";
  return "low";
}

function marketSource(ctx: Ctx): DataSource {
  return ctx.m?.isDemo ? "demo" : "cached";
}

function buildScore(
  ctx: Ctx,
  key: string,
  label: string,
  factors: Factor[],
  opts: { minKnown?: number; insufficient: string; extraRecs?: (score: number | null) => RecTemplate[]; unknownRecs?: RecTemplate[] },
): Built {
  const known = factors.filter((f): f is Factor & { value: number } => f.value !== null && Number.isFinite(f.value));
  const minKnown = opts.minKnown ?? 1;
  const hasCore = factors.some((f) => f.core) ? known.some((f) => f.core) : known.length > 0;
  const totalW = known.reduce((s, f) => s + f.weight, 0);
  const enough = hasCore && known.length >= minKnown && totalW > 0;

  const reasons: Reason[] = factors.map((f) =>
    f.value === null
      ? { label: f.label, detail: f.detail, impact: "neutral" as Impact }
      : { label: f.label, detail: f.detail, impact: impactOf(f.value), weight: Math.round((f.weight / (totalW || 1)) * 100) / 100, source: f.market ? marketSource(ctx) : ("user" as DataSource) },
  );

  const recs: BehaviouralRecommendation[] = [];
  const addRec = (id: string, t: RecTemplate, value: number | null) => recs.push({ id: `${key}.${id}`, area: key, title: t.title, detail: t.detail, priority: priorityFor(value, t.priority) });

  if (!enough) {
    for (const t of opts.unknownRecs ?? []) addRec(`unknown-${recs.length}`, t, null);
    for (const f of factors) if (f.rec?.whenUnknown && f.value === null) addRec(f.id, f.rec, null);
    return {
      score: { key, label, score: null, direction: "higher-better", summary: `INSUFFICIENT DATA — ${opts.insufficient}`, reasons, confidence: insufficient(opts.insufficient) },
      recs,
    };
  }

  const score = Math.round((100 * known.reduce((s, f) => s + f.weight * f.value, 0)) / totalW);
  const usesMarket = known.some((f) => f.market);
  const confidence = computeConfidence({
    freshnessHours: usesMarket ? null : 0,
    supportingPoints: known.length,
    pointsForFullSupport: factors.length,
    minimumPoints: minKnown,
    providerReliability: usesMarket ? Math.min(ctx.draftReliability, ctx.marketReliability) : ctx.draftReliability,
  });
  const weakest = [...known].sort((a, b) => a.value - b.value)[0];
  const unknownCount = factors.length - known.length;
  const summary =
    `${band(score)}. ` +
    (weakest && weakest.value < 0.6 ? `Weakest signal: ${weakest.label.toLowerCase()}.` : "The known signals look healthy.") +
    (unknownCount ? ` ${plural(unknownCount, "signal")} unknown.` : "");

  for (const f of factors) {
    if (!f.rec) continue;
    if (f.value === null ? f.rec.whenUnknown : f.value < (f.rec.below ?? 0.6)) addRec(f.id, f.rec, f.value);
  }
  for (const [i, t] of (opts.extraRecs?.(score) ?? []).entries()) addRec(`extra-${i}`, t, score / 100);
  return { score: { key, label, score, direction: "higher-better", summary, reasons, confidence }, recs };
}

// ---------------------------------------------------------------------------
// Shared signal calculations
// ---------------------------------------------------------------------------

function titleLengthFactor(ctx: Ctx, weight: number, withRec: boolean): Factor {
  const len = ctx.title.length;
  if (!ctx.hasTitle) return { id: "title_length", label: "Title length", value: null, weight, detail: "No title yet.", core: true };
  const value = len > EBAY_TITLE_MAX_CHARS ? 0.4 : len >= 55 ? 1 : len >= 40 ? 0.75 : len >= 25 ? 0.5 : 0.25;
  const detail =
    len > EBAY_TITLE_MAX_CHARS
      ? `${len} characters — over eBay's ${EBAY_TITLE_MAX_CHARS}-character limit.`
      : `${len} of ${EBAY_TITLE_MAX_CHARS} characters used${len >= 55 ? "." : " — room for more specific detail."}`;
  const rec: RecTemplate | undefined = !withRec
    ? undefined
    : len > EBAY_TITLE_MAX_CHARS
      ? {
          title: `Shorten the title to ${EBAY_TITLE_MAX_CHARS} characters`,
          detail: `eBay titles are limited to ${EBAY_TITLE_MAX_CHARS} characters (${len} now). Keep the brand, product type and key specification; drop filler words.`,
          below: 0.7,
          priority: "high",
        }
      : {
          title: `Use more of the ${EBAY_TITLE_MAX_CHARS}-character title`,
          detail: `Your title is ${len} characters. Add accurate, specific details buyers look for — brand, model, size, capacity or compatibility — taken from the product's real details.`,
          below: 0.8,
        };
  return { id: "title_length", label: "Title length", value, weight, detail, core: true, rec };
}

const DIMENSION_TEXT = /\b\d+(?:[.,]\d+)?\s?(?:mm|cm|metres?|meters?|inch(?:es)?|ft|feet|kg|g|grams?|lbs?|oz|ml|litres?|liters?|l)\b|\d\s?(?:"|”)/i;
const DIMENSION_KEYS = /size|dimension|length|width|height|depth|capacity|volume|weight|diameter/i;

function hasDimensions(ctx: Ctx): boolean {
  return DIMENSION_TEXT.test(ctx.copy) || ctx.specifics.some(([k]) => DIMENSION_KEYS.test(k));
}

function photoValue(n: number): number {
  return n <= 0 ? 0 : n === 1 ? 0.25 : n <= 3 ? 0.55 : n <= 7 ? 0.85 : 1;
}

/** Total price compared with the market median (which includes postage). */
function priceRatio(ctx: Ctx): { ratio: number; total: number; median: number; includesPostage: boolean } | null {
  const median = num(ctx.m?.medianPrice);
  if (ctx.price === null || median === null || median <= 0) return null;
  const total = ctx.price + (ctx.postage ?? 0);
  return { ratio: total / median, total, median, includesPostage: ctx.postage !== null };
}

const HYPE_TERMS = new Set([
  "free", "postage", "p&p", "delivery", "fast", "quick", "next", "day", "sale", "cheap", "cheapest", "best", "quality", "genuine", "seller", "stock",
  "brand", "hot", "top", "offer", "deal", "deals", "bargain", "dispatch", "shipping", "rrp", "l@@k", "look", "wow", "rated", "only", "left", "hurry",
  "limited", "last", "uk's", "official", "authentic", "original", "amazing", "great", "new", "sealed", "boxed", "bnib", "bnwt", "post",
]);

/** Terms common across competitor titles (document frequency), never their wording. */
export function marketTitleTerms(competitorTitles: string[], max = 10): Array<{ term: string; share: number }> {
  const titles = competitorTitles.filter((t) => t && t.trim());
  if (titles.length < 3) return [];
  const df = new Map<string, number>();
  for (const t of titles) {
    const set = new Set(words(t).filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !HYPE_TERMS.has(w) && /[a-z0-9]/.test(w)));
    for (const w of set) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const minCount = Math.max(2, Math.ceil(titles.length * 0.25));
  return [...df.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([term, c]) => ({ term, share: c / titles.length }))
    .filter((t) => violatesGuardrails(t.term).length === 0);
}

/** Item-specific names filled in by at least 40% of competitors (needs ≥ 3 competitors with specifics). */
function commonAspectKeys(m: MarketContext | null): string[] {
  const lists = (m?.competitorAspectKeys ?? []).filter((l) => l.length > 0);
  if (lists.length < 3) return [];
  const df = new Map<string, { name: string; n: number }>();
  for (const l of lists) {
    for (const k of new Set(l.map((x) => x.trim()).filter(Boolean))) {
      const lk = k.toLowerCase();
      const e = df.get(lk) ?? { name: k, n: 0 };
      e.n += 1;
      df.set(lk, e);
    }
  }
  return [...df.values()]
    .filter((e) => e.n / lists.length >= 0.4)
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .map((e) => e.name);
}

// ---------------------------------------------------------------------------
// Sub-scores
// ---------------------------------------------------------------------------

const FILLER_LEAD = new Set([
  "l@@k", "look", "wow", "new", "brand", "sale", "hot", "amazing", "best", "cheap", "free", "offer", "deal", "bargain", "top", "quality", "stunning", "must",
  "bnib", "bnwt", "fantastic", "great", "super", "mega", "awesome",
]);

function attentionHierarchy(ctx: Ctx): Built {
  const lead = ctx.title
    .toLowerCase()
    .split(/\s+/)
    .slice(0, 3)
    .map((w) => w.replace(/[^a-z0-9@]+/g, ""))
    .filter(Boolean);
  const fillers = lead.filter((w) => FILLER_LEAD.has(w));
  const front: Factor = !ctx.hasTitle
    ? { id: "title_front", label: "Title leads with the item", value: null, weight: 1, detail: "No title yet." }
    : {
        id: "title_front",
        label: "Title leads with the item",
        value: fillers.length === 0 ? 1 : fillers.length === 1 ? 0.65 : 0.35,
        weight: 1,
        detail: fillers.length ? `Opens with filler (${quoteList(fillers)}) instead of what the item is.` : "The first words describe the item.",
        rec: {
          title: "Lead the title with what the item is",
          detail: `The first words get the most attention in search results. Start with the brand (if any) and the product type, and drop filler such as ${quoteList(fillers)}.`,
          below: 0.7,
        },
      };

  const brand = specific(ctx, "Brand");
  const brandKnown = brand !== null && !NO_BRAND.test(brand);
  let brandFactor: Factor;
  if (!ctx.hasTitle || !brandKnown) {
    brandFactor = { id: "brand_position", label: "Brand position", value: null, weight: 0.6, detail: ctx.hasTitle ? "No brand in the item specifics, so its position can't be checked." : "No title yet." };
  } else {
    const titleWords = ctx.title.toLowerCase().split(/\s+/);
    const brandFirst = brand.toLowerCase().split(/\s+/)[0];
    const idx = titleWords.findIndex((w) => w.replace(/[^a-z0-9&'-]+/g, "") === brandFirst.replace(/[^a-z0-9&'-]+/g, ""));
    const value = idx === -1 ? 0.35 : idx < 4 ? 1 : 0.6;
    brandFactor = {
      id: "brand_position",
      label: "Brand position",
      value,
      weight: 0.6,
      detail: idx === -1 ? `Item specifics list "${brand}" as the brand, but the title doesn't mention it.` : idx < 4 ? `"${brand}" appears early in the title.` : `"${brand}" appears late in the title.`,
      rec: {
        title: idx === -1 ? "Include the brand in the title" : "Move the brand nearer the start of the title",
        detail: `Your item specifics list "${brand}" as the brand. Buyers scanning search results recognise brands quickly, so put it among the first few words.`,
        below: 0.7,
      },
    };
  }

  let leadFactor: Factor;
  if (ctx.desc !== null && ctx.desc.length > 0) {
    const first = ctx.desc.split(/(?<=[.!?])\s+|\n+/).find((s) => s.trim()) ?? ctx.desc;
    const n = wordCount(first);
    leadFactor = {
      id: "description_lead",
      label: "Description opens with a summary",
      value: n <= 25 ? 1 : n <= 40 ? 0.7 : 0.4,
      weight: 0.8,
      detail: n <= 25 ? `Opens with a short ${n}-word sentence.` : `The opening sentence is ${n} words long.`,
      rec: { title: "Open the description with a one-line summary", detail: "Start with one short sentence saying exactly what the item is and its most useful fact, then give the details.", below: 0.75 },
    };
  } else if (ctx.desc === "") {
    leadFactor = { id: "description_lead", label: "Description opens with a summary", value: 0.1, weight: 0.8, detail: "The description is empty.", rec: { title: "Open the description with a one-line summary", detail: "Start with one short sentence saying exactly what the item is and its most useful fact, then give the details." } };
  } else if (ctx.bullets.length) {
    leadFactor = { id: "description_lead", label: "Description opens with a summary", value: 0.8, weight: 0.8, detail: `${plural(ctx.bullets.length, "key point")} give buyers a scannable lead.` };
  } else {
    leadFactor = { id: "description_lead", label: "Description opens with a summary", value: null, weight: 0.8, detail: "Description not provided." };
  }

  const images = num(ctx.d.imageCount);
  const photo: Factor =
    images === null
      ? { id: "main_photo", label: "Main photo", value: null, weight: 1, detail: "Photo count not provided." }
      : {
          id: "main_photo",
          label: "Main photo",
          value: images >= 1 ? 1 : 0,
          weight: 1,
          detail: images >= 1 ? "Has a main photo — the first thing buyers notice." : "No photos — the main photo is the first thing buyers notice in search results.",
          rec: { title: "Add a main photo of the actual item", detail: "The main photo is what buyers notice first in search results. Use a clear photo of the actual item on a plain, light background.", priority: "high" },
        };

  return buildScore(ctx, "attention_hierarchy", SUB_SCORE_LABELS.attention_hierarchy, [titleLengthFactor(ctx, 1, true), front, brandFactor, leadFactor, photo], {
    minKnown: 2,
    insufficient: "add a title (and ideally a description and photo count) to assess what buyers notice first.",
  });
}

function cognitiveFluency(ctx: Ctx): Built {
  const longWords = ctx.copy.split(/\s+/).map((w) => w.replace(/[^A-Za-z]/g, "")).filter((w) => w.length >= 4);
  const capsWords = longWords.filter((w) => w === w.toUpperCase());
  const capsShare = longWords.length ? capsWords.length / longWords.length : 0;
  const caps: Factor = !ctx.hasText || longWords.length < 3
    ? { id: "capitals", label: "Capitalisation", value: null, weight: 1, detail: "Not enough text to judge." }
    : {
        id: "capitals",
        label: "Capitalisation",
        value: capsShare > 0.6 ? 0.2 : capsShare > 0.3 ? 0.55 : 1,
        weight: 1,
        detail: capsShare > 0.3 ? `${Math.round(capsShare * 100)}% of longer words are in capitals, which is harder to read.` : "Normal capitalisation.",
        rec: { title: "Write in sentence or title case, not capitals", detail: `${Math.round(capsShare * 100)}% of longer words are in capitals. Keep capitals for brand names and model codes.` },
      };

  const symbolMatches = [...ctx.copy.matchAll(/[!?]{2,}|@@|\*{2,}|~{2,}|#{2,}|\${2,}|\p{Extended_Pictographic}/gu)].map((m) => m[0]);
  const titleBangs = (ctx.title.match(/!/g) ?? []).length;
  const symbolCount = symbolMatches.length + (titleBangs && !symbolMatches.some((s) => s.includes("!")) ? 1 : 0);
  const symbols: Factor = !ctx.hasText
    ? { id: "symbols", label: "Punctuation and symbols", value: null, weight: 0.8, detail: "No text yet." }
    : {
        id: "symbols",
        label: "Punctuation and symbols",
        value: symbolCount === 0 ? 1 : symbolCount === 1 ? 0.6 : 0.25,
        weight: 0.8,
        detail: symbolCount ? `${plural(symbolCount, "instance")} of repeated punctuation, symbols or emoji.` : "Clean punctuation.",
        rec: { title: "Remove repeated punctuation, symbols and emoji", detail: "Plain wording reads faster and looks more professional than repeated punctuation, symbol runs or emoji." },
      };

  const counts = new Map<string, number>();
  for (const w of words(ctx.title)) if (w.length >= 3 && !STOPWORDS.has(w) && !/^\d/.test(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  const repeated = [...counts.entries()].filter(([, c]) => c >= 2).map(([w]) => w);
  const repeats: Factor = !ctx.hasTitle
    ? { id: "repeated_words", label: "Repeated words in title", value: null, weight: 0.8, detail: "No title yet." }
    : {
        id: "repeated_words",
        label: "Repeated words in title",
        value: repeated.length === 0 ? 1 : repeated.length === 1 ? 0.7 : 0.35,
        weight: 0.8,
        detail: repeated.length ? `Repeated: ${quoteList(repeated)}.` : "No repeated words.",
        rec: { title: "Remove repeated words from the title", detail: `Repeated: ${quoteList(repeated)}. Repeating words adds no information and uses up title space.`, below: 0.75 },
      };

  let sentences: Factor = { id: "sentence_length", label: "Sentence length", value: null, weight: 1, detail: "Description not provided (or too short to judge)." };
  if (ctx.desc && wordCount(ctx.desc) >= 15) {
    const parts = ctx.desc.split(/[.!?\n]+/).map((s) => s.trim()).filter((s) => wordCount(s) > 0);
    const avg = parts.length ? wordCount(ctx.desc) / parts.length : wordCount(ctx.desc);
    sentences = {
      id: "sentence_length",
      label: "Sentence length",
      value: avg <= 18 ? 1 : avg <= 25 ? 0.75 : avg <= 35 ? 0.45 : 0.2,
      weight: 1,
      detail: `Average ${Math.round(avg)} words per sentence${avg <= 18 ? " — easy to skim." : "."}`,
      rec: { title: "Use shorter sentences", detail: `Sentences average ${Math.round(avg)} words. Aim for under 20 so buyers can skim.`, below: 0.8 },
    };
  }

  return buildScore(ctx, "cognitive_fluency", SUB_SCORE_LABELS.cognitive_fluency, [caps, symbols, repeats, sentences], {
    minKnown: 2,
    insufficient: "add a title and description to assess how easy the listing is to read.",
  });
}

function feedbackPctValue(pct: number): number {
  return pct >= 99.5 ? 1 : pct >= 99 ? 0.85 : pct >= 98 ? 0.65 : pct >= 97 ? 0.45 : pct >= 95 ? 0.3 : 0.1;
}

function trust(ctx: Ctx): Built {
  const pct = num(ctx.d.sellerFeedbackPct);
  const feedback: Factor =
    pct === null
      ? { id: "feedback_pct", label: "Seller feedback", value: null, weight: 1.2, detail: "Positive feedback percentage not provided.", core: true }
      : {
          id: "feedback_pct",
          label: "Seller feedback",
          value: feedbackPctValue(pct),
          weight: 1.2,
          detail: `${pct}% positive feedback (from your draft).`,
          core: true,
          rec: {
            title: "Tackle the causes of negative feedback",
            detail: `Your positive feedback is ${pct}%. Check recent negative and neutral feedback for recurring causes (late dispatch, item not as described) and fix them at source.`,
          },
        };
  const ret = ctx.d.returnsAccepted;
  const returns: Factor =
    ret === null || ret === undefined
      ? { id: "returns_policy", label: "Returns policy", value: null, weight: 1, detail: "Returns policy not provided.", core: true }
      : { id: "returns_policy", label: "Returns policy", value: ret ? 1 : 0.3, weight: 1, detail: ret ? "Returns accepted." : "No returns accepted.", core: true };
  const condition: Factor = ctx.d.condition?.trim()
    ? { id: "condition_stated", label: "Condition stated", value: 1, weight: 0.8, detail: `Condition: ${ctx.d.condition.trim()}.`, core: true }
    : {
        id: "condition_stated",
        label: "Condition stated",
        value: null,
        weight: 0.8,
        detail: "Condition not provided.",
        core: true,
        rec: { title: "State the item's condition", detail: "Condition is one of the first things buyers check. Choose the eBay condition that matches the item exactly.", whenUnknown: true, priority: "medium" },
      };
  const brand = specific(ctx, "Brand");
  const mpn = specific(ctx, "MPN", "Manufacturer Part Number");
  const idCount = (brand ? 1 : 0) + (mpn ? 1 : 0);
  const identity: Factor = !ctx.hasTitle
    ? { id: "identity", label: "Product identity", value: null, weight: 0.7, detail: "No title yet." }
    : {
        id: "identity",
        label: "Product identity",
        value: idCount === 2 ? 1 : idCount === 1 ? 0.7 : 0.35,
        weight: 0.7,
        detail: idCount === 2 ? "Brand and MPN are stated." : idCount === 1 ? `${brand ? "Brand" : "MPN"} stated; ${brand ? "MPN" : "brand"} missing.` : "Neither brand nor MPN is stated in item specifics.",
        rec: { title: "Add Brand and MPN item specifics", detail: "Fill these in exactly as on the product or its packaging. If the item is unbranded, say so rather than leaving it blank.", below: 0.75 },
      };
  const claims: Factor = !ctx.hasText
    ? { id: "claims", label: "No unsupported claims", value: null, weight: 1, detail: "No text yet." }
    : {
        id: "claims",
        label: "No unsupported claims",
        value: ctx.warnings.length === 0 ? 1 : ctx.warnings.length === 1 ? 0.45 : 0.15,
        weight: 1,
        detail: ctx.warnings.length ? `${plural(ctx.warnings.length, "phrase")} could put buyers off or be hard to back up (see Warnings).` : "No pressure language or unverifiable claims found.",
        rec: {
          title: "Take out or back up the flagged phrases",
          detail: `${plural(ctx.warnings.length, "phrase")} in your draft could put buyers off or be hard to back up (see Warnings). Keep a claim only if it is true and you can evidence it.`,
          priority: ctx.warnings.length >= 2 ? "high" : "medium",
        },
      };
  const location: Factor = ctx.location
    ? { id: "location_stated", label: "Item location stated", value: 1, weight: 0.5, detail: `Ships from ${ctx.location}.`, core: true }
    : { id: "location_stated", label: "Item location stated", value: null, weight: 0.5, detail: "Item location not provided.", core: true };

  return buildScore(ctx, "trust", SUB_SCORE_LABELS.trust, [feedback, returns, condition, identity, claims, location], {
    minKnown: 2,
    insufficient: "add seller feedback, returns policy, condition or item location to assess trust.",
  });
}

function perceivedValue(ctx: Ctx): Built {
  const pr = priceRatio(ctx);
  const median = num(ctx.m?.medianPrice);
  const viable = num(ctx.m?.minViablePrice);
  let price: Factor;
  if (!pr) {
    price = {
      id: "price_vs_median",
      label: "Price vs market median",
      value: null,
      weight: 1.4,
      detail: ctx.price === null ? "Price not provided." : "No market median price to compare with.",
      core: true,
      market: true,
    };
  } else {
    const pctDiff = Math.round((pr.ratio - 1) * 100);
    const value = pr.ratio < 0.6 ? 0.6 : pr.ratio <= 0.95 ? 1 : pr.ratio <= 1.05 ? 0.85 : pr.ratio <= 1.15 ? 0.6 : pr.ratio <= 1.3 ? 0.4 : 0.2;
    const where = pctDiff === 0 ? "in line with" : pctDiff > 0 ? `${pctDiff}% above` : `${-pctDiff}% below`;
    price = {
      id: "price_vs_median",
      label: "Price vs market median",
      value,
      weight: 1.4,
      detail: `${pr.includesPostage ? "Total" : "Item price"} ${formatMoney(pr.total, ctx.cur)} is ${where} the median of ${formatMoney(pr.median, ctx.cur)}${pr.includesPostage ? "" : " (postage unknown; the median includes postage)"}${ctx.m?.isDemo ? " — demo market data" : ""}.`,
      core: true,
      market: true,
      rec:
        pr.ratio < 0.6
          ? {
              title: "Check a much lower price doesn't raise doubts",
              detail: `Your price is ${-pctDiff}% below the market median. Buyers may question condition or authenticity, so make sure the description explains the item clearly.`,
              below: 0.65,
              priority: "low",
            }
          : {
              title: "Explain the price difference, or review your price",
              detail: `Your price (${formatMoney(pr.total, ctx.cur)}) is ${where} the market median (${formatMoney(pr.median, ctx.cur)}). If your offer is better — what's included, condition, dispatch speed — say so clearly; otherwise consider moving closer to the median${viable !== null ? `, staying at or above your minimum viable price of ${formatMoney(viable, ctx.cur)}` : ""}.`,
              below: 0.7,
            },
    };
  }

  const included = /\b(?:includes?|included|in the box|comes with|pack of|set of|bundle|contents?|\d+\s?x\s|\d+\s?(?:pcs|pieces|pack))\b/i.test(ctx.allText);
  const signals = (ctx.bullets.length >= 3 ? 1 : 0) + (included ? 1 : 0) + (ctx.specifics.length >= 5 ? 1 : 0);
  const comms: Factor = !ctx.hasText
    ? { id: "value_communication", label: "Value made concrete", value: null, weight: 1, detail: "No text yet." }
    : {
        id: "value_communication",
        label: "Value made concrete",
        value: signals / 3,
        weight: 1,
        detail: `${signals} of 3 value signals: key points ${ctx.bullets.length >= 3 ? "✓" : "✗"}, what's included ${included ? "✓" : "✗"}, 5+ item specifics ${ctx.specifics.length >= 5 ? "✓" : "✗"}.`,
        rec: { title: "Make the value concrete", detail: "State exactly what's included (quantity, pack size, accessories that really come with it) and the key specifications, using the product's real details.", below: 0.67 },
      };

  const extra: RecTemplate[] = [];
  if (pr && viable !== null && pr.total < viable) {
    extra.push({
      title: "Price is below your minimum viable price",
      detail: `At ${formatMoney(pr.total, ctx.cur)} you're below your minimum viable price of ${formatMoney(viable, ctx.cur)} (from your minimum profit and margin settings). Check the numbers before listing.`,
      priority: "high",
    });
  }
  const built = buildScore(ctx, "perceived_value", SUB_SCORE_LABELS.perceived_value, [price, comms], {
    insufficient: ctx.price === null ? "add your price to assess perceived value." : "perceived value needs a market median price to compare against.",
    extraRecs: () => extra,
  });
  if (pr && viable !== null && median !== null && viable > median) {
    built.score.reasons.push({ label: "Market vs your costs", detail: `The market median (${formatMoney(median, ctx.cur)}) is below your minimum viable price (${formatMoney(viable, ctx.cur)}).`, impact: "negative" });
  }
  return built;
}

const USED_CONDITION = /used|pre-?owned|refurb|for parts|not working|spares/i;
const CONDITION_DETAIL = /scratch|mark|wear|tested|working|fault|defect|scuff|dent|mint|excellent condition|good condition|fully functional|signs of use/i;

function riskReduction(ctx: Ctx): Built {
  const cond = ctx.d.condition?.trim() || null;
  const usedNoDetail = cond !== null && USED_CONDITION.test(cond) && !CONDITION_DETAIL.test(ctx.copy);
  const condition: Factor =
    cond === null
      ? { id: "condition", label: "Condition clarity", value: null, weight: 1, detail: "Condition not provided.", core: true }
      : {
          id: "condition",
          label: "Condition clarity",
          value: usedNoDetail ? 0.55 : 1,
          weight: 1,
          detail: usedNoDetail ? `${cond} — but the text doesn't describe wear or testing.` : `${cond}${USED_CONDITION.test(cond) ? ", with condition details in the text" : ""}.`,
          core: true,
          rec: { title: "Describe the item's actual condition", detail: "For used or refurbished items, mention any marks or wear and whether it has been tested. Clear photos of any flaws prevent surprises." },
        };
  const dims = hasDimensions(ctx);
  const size: Factor = !ctx.hasText
    ? { id: "size_info", label: "Size and dimensions", value: null, weight: 1, detail: "No text yet." }
    : {
        id: "size_info",
        label: "Size and dimensions",
        value: dims ? 1 : 0.35,
        weight: 1,
        detail: dims ? "Measurements or size information found." : "No measurements, capacity or size found.",
        rec: { title: "Add size and dimensions", detail: "Add dimensions, capacity or weight from the product's real specifications so buyers know it suits their needs." },
      };
  const ret = ctx.d.returnsAccepted;
  const window = num(ctx.d.returnWindowDays);
  const returns: Factor =
    ret === null || ret === undefined
      ? { id: "returns", label: "Returns safety net", value: null, weight: 1, detail: "Returns policy not provided.", core: true }
      : {
          id: "returns",
          label: "Returns safety net",
          value: ret ? (window !== null && window >= 30 ? 1 : 0.8) : 0.25,
          weight: 1,
          detail: ret ? `Returns accepted${window !== null ? ` (${window} days)` : ""}.` : "No returns — buyers carry the risk.",
          core: true,
        };
  const images = num(ctx.d.imageCount);
  const photos: Factor =
    images === null
      ? { id: "photos", label: "Photos of the item", value: null, weight: 0.8, detail: "Photo count not provided.", core: true }
      : { id: "photos", label: "Photos of the item", value: images >= 6 ? 1 : images >= 4 ? 0.85 : images >= 2 ? 0.55 : images === 1 ? 0.3 : 0, weight: 0.8, detail: `${plural(images, "photo")}.`, core: true };

  return buildScore(ctx, "risk_reduction", SUB_SCORE_LABELS.risk_reduction, [condition, size, returns, photos], {
    minKnown: 2,
    insufficient: "add condition, returns policy or photo count to assess how much risk buyers perceive.",
  });
}

function socialProof(ctx: Ctx): Built {
  const score = num(ctx.d.sellerFeedbackScore);
  const pct = num(ctx.d.sellerFeedbackPct);
  const volume: Factor =
    score === null
      ? { id: "feedback_volume", label: "Feedback score", value: null, weight: 1, detail: "Feedback score not provided.", core: true }
      : {
          id: "feedback_volume",
          label: "Feedback score",
          value: score <= 0 ? 0.05 : logScale(score, 1000),
          weight: 1,
          detail: `Feedback score ${score} (your real eBay feedback, from the draft).`,
          core: true,
          rec: {
            title: "Build feedback through reliable service",
            detail: `Feedback score ${score}. Feedback builds over time from real buyers — accurate descriptions, quick dispatch and fast replies to messages are what earn it.`,
            below: 0.5,
            priority: "low",
          },
        };
  const positive: Factor =
    pct === null
      ? { id: "feedback_pct", label: "Positive feedback", value: null, weight: 1, detail: "Positive feedback percentage not provided.", core: true }
      : { id: "feedback_pct", label: "Positive feedback", value: feedbackPctValue(pct), weight: 1, detail: `${pct}% positive.`, core: true };
  return buildScore(ctx, "social_proof", SUB_SCORE_LABELS.social_proof, [volume, positive], {
    insufficient: "no seller feedback provided. Social proof only uses your real eBay feedback — never invented reviews or sold counts.",
    unknownRecs: [
      {
        title: "Enter your seller feedback figures",
        detail: "Add your real feedback score and positive percentage to this draft so social proof can be assessed. Social proof here only ever uses your genuine eBay feedback.",
        priority: "low",
      },
    ],
  });
}

function choiceEase(ctx: Ctx): Built {
  const v = num(ctx.d.variationCount);
  const variations: Factor =
    v === null
      ? { id: "variations", label: "Number of options", value: null, weight: 1.2, detail: "Variation count not provided.", core: true }
      : {
          id: "variations",
          label: "Number of options",
          value: v <= 1 ? 1 : v <= 6 ? 0.9 : v <= 15 ? 0.7 : v <= 30 ? 0.45 : 0.25,
          weight: 1.2,
          detail: v <= 1 ? "A single item — no choice to make." : `${v} variations to choose from.`,
          core: true,
          rec: { title: "Simplify the variation choice", detail: `${v} variations is a lot to choose from. Consider splitting very different options into separate listings, and give each variation its own photo.` },
        };
  const optionMatch = ctx.title.match(/(?:\b[\w-]+\s*\/\s*){2,}[\w-]+|\b(?:various|assorted|choose|select|pick)\b/i);
  const titleOptions: Factor = !ctx.hasTitle
    ? { id: "title_options", label: "Options listed in the title", value: null, weight: 0.8, detail: "No title yet." }
    : {
        id: "title_options",
        label: "Options listed in the title",
        value: optionMatch ? 0.45 : 1,
        weight: 0.8,
        detail: optionMatch ? `The title lists options ("${optionMatch[0]}").` : "The title describes one clear item.",
        rec: { title: "Move option lists out of the title", detail: `The title lists options${optionMatch ? ` ("${optionMatch[0]}")` : ""}. Use eBay variations or item specifics for options and keep the title about the item itself.` },
      };
  return buildScore(ctx, "choice_ease", SUB_SCORE_LABELS.choice_ease, [variations, titleOptions], {
    insufficient: "add the number of variations to assess choice friction.",
  });
}

function pricePresentation(ctx: Ctx): Built {
  const p = ctx.price;
  const post = ctx.postage;
  let share: Factor;
  if (p === null || post === null) {
    share = {
      id: "postage_share",
      label: "Clear total price",
      value: null,
      weight: 1.2,
      detail: p === null ? "Price not provided." : "Postage price not provided — buyers compare the total.",
      core: true,
      rec: p !== null ? { title: "Set the postage price", detail: "Buyers compare total cost. Add your postage price (or free postage) to the draft.", whenUnknown: true, priority: "medium" } : undefined,
    };
  } else {
    const s = p + post > 0 ? post / (p + post) : 0;
    share = {
      id: "postage_share",
      label: "Clear total price",
      value: post === 0 ? 1 : s <= 0.15 ? 0.85 : s <= 0.3 ? 0.55 : s <= 0.5 ? 0.3 : 0.1,
      weight: 1.2,
      detail: post === 0 ? `Free postage — ${formatMoney(p, ctx.cur)} is the whole price.` : `Postage is ${Math.round(s * 100)}% of the ${formatMoney(p + post, ctx.cur)} total.`,
      core: true,
      rec: {
        title: "Make the total price clear upfront",
        detail: `Postage is ${Math.round(s * 100)}% of the total (${formatMoney(p, ctx.cur)} + ${formatMoney(post, ctx.cur)}). Charge your real postage cost or include it in the item price, so the first price buyers see is close to what they pay.`,
      },
    };
  }
  const freePct = num(ctx.m?.freeShippingPct);
  const vsMarket: Factor =
    p === null || post === null || freePct === null
      ? { id: "free_vs_market", label: "Postage vs comparable listings", value: null, weight: 0.8, detail: freePct === null ? "Competitor postage not known." : "Postage price not provided.", market: true }
      : {
          id: "free_vs_market",
          label: "Postage vs comparable listings",
          value: post === 0 ? 1 : freePct >= 60 ? 0.35 : freePct >= 30 ? 0.6 : 0.85,
          weight: 0.8,
          detail: `${freePct}% of comparable listings offer free postage${post === 0 ? "; so do you" : "; you charge postage"}${ctx.m?.isDemo ? " (demo market data)" : ""}.`,
          market: true,
          rec: { title: "Consider free postage", detail: `${freePct}% of comparable listings offer free postage. If it fits your margin, include postage in the item price and offer free postage.` },
        };
  const priceWarnings = ctx.warnings.filter((w) => /^Price comparison|^Extra fee|^Most of the total/.test(w.issue));
  const claims: Factor =
    p === null || !ctx.hasText
      ? { id: "price_claims", label: "No unsupported price claims", value: null, weight: 1, detail: p === null ? "Price not provided." : "No text yet." }
      : {
          id: "price_claims",
          label: "No unsupported price claims",
          value: priceWarnings.length ? 0.15 : 1,
          weight: 1,
          detail: priceWarnings.length ? `${plural(priceWarnings.length, "price claim")} need evidence (see Warnings).` : "No price comparisons or extra fees in the text.",
          rec: {
            title: "Take out unsupported price comparisons",
            detail: "Price comparisons, discounts and extra fees in the text need evidence that the higher price was genuinely charged, or belong in the price itself (see Warnings). For a real sale, use eBay's own promotion tools.",
            priority: "high",
          },
        };
  return buildScore(ctx, "price_presentation", SUB_SCORE_LABELS.price_presentation, [share, vsMarket, claims], {
    minKnown: 2,
    insufficient: p === null ? "add your price and postage to assess how the price is presented." : "add your postage price to assess how the total price is presented.",
  });
}

const LIST_LINE = /^\s*(?:[-•*✓✔▪►]|\d+[.)])\s+/;

function informationClarity(ctx: Ctx): Built {
  let length: Factor;
  if (ctx.desc === null) {
    length = { id: "description_length", label: "Description detail", value: null, weight: 1.2, detail: "Description not provided.", core: true };
  } else {
    const n = wordCount(ctx.desc);
    length = {
      id: "description_length",
      label: "Description detail",
      value: n === 0 ? 0 : n < 30 ? 0.3 : n < 80 ? 0.65 : n <= 600 ? 1 : 0.75,
      weight: 1.2,
      detail: n === 0 ? "The description is empty." : `${n} words${n > 600 ? " — long; make sure key facts come first" : n < 80 ? " — quite brief" : ""}.`,
      core: true,
      rec:
        n > 600
          ? { title: "Put the key facts first", detail: `The description is ${n} words. Lead with the essentials so buyers don't have to dig.`, below: 0.8, priority: "low" }
          : { title: "Write a fuller description", detail: `Describe what the item is, what's included, key specifications and condition — using only the product's real details (${n} words now).`, below: 0.8 },
    };
  }
  const listLines = (ctx.desc ?? "").split("\n").filter((l) => LIST_LINE.test(l)).length;
  let points: Factor;
  if (ctx.bullets.length) {
    points = { id: "key_points", label: "Key points", value: ctx.bullets.length >= 3 ? 1 : 0.6, weight: 0.8, detail: `${plural(ctx.bullets.length, "key point")}.`, core: true };
  } else if (ctx.desc !== null) {
    points = {
      id: "key_points",
      label: "Key points",
      value: listLines >= 3 ? 0.9 : 0.4,
      weight: 0.8,
      detail: listLines >= 3 ? `${listLines} list lines in the description.` : "No short list of key facts.",
      rec: { title: "Add a short list of key facts", detail: "Three to six short points (what it is, size, what's included, compatibility) are easier to scan than paragraphs." },
    };
  } else {
    points = { id: "key_points", label: "Key points", value: null, weight: 0.8, detail: "No key points or description provided." };
  }
  const n = ctx.specifics.length;
  const specifics: Factor = !ctx.hasTitle
    ? { id: "specifics_count", label: "Item specifics filled", value: null, weight: 1, detail: "No title yet." }
    : {
        id: "specifics_count",
        label: "Item specifics filled",
        value: n === 0 ? 0 : n <= 3 ? 0.35 : n <= 7 ? 0.7 : 1,
        weight: 1,
        detail: `${plural(n, "item specific")} filled.`,
        rec: { title: "Fill in more item specifics", detail: `${plural(n, "item specific")} filled. Complete the ones that apply with accurate values — buyers filter by them.`, below: 0.75 },
      };
  return buildScore(ctx, "information_clarity", SUB_SCORE_LABELS.information_clarity, [length, points, specifics], {
    minKnown: 2,
    insufficient: "add a description or key points to assess how clearly the listing informs buyers.",
  });
}

function visualHierarchy(ctx: Ctx): Built {
  const images = num(ctx.d.imageCount);
  const photos: Factor =
    images === null
      ? {
          id: "photo_count",
          label: "Photo count",
          value: null,
          weight: 1.4,
          detail: "Photo count not provided.",
          core: true,
          rec: { title: "Record how many photos you'll use", detail: "Add the photo count to the draft so the visual side of the listing can be assessed.", whenUnknown: true, priority: "low" },
        }
      : {
          id: "photo_count",
          label: "Photo count",
          value: photoValue(images),
          weight: 1.4,
          detail: `${plural(images, "photo")} (eBay allows up to 24).`,
          core: true,
          rec: {
            title: "Add more photos of the actual item",
            detail: `${plural(images, "photo")} now. eBay allows up to 24; four to eight clear photos — a main shot on a plain background, other angles, details and something for scale — help buyers decide.`,
            below: 0.8,
          },
        };
  let structure: Factor;
  if (ctx.desc === null) {
    structure = { id: "description_structure", label: "Description layout", value: null, weight: 1, detail: "Description not provided.", core: true };
  } else {
    const n = wordCount(ctx.desc);
    const blocks = ctx.desc.split(/\n+/).filter((l) => l.trim()).length;
    const structured = blocks >= 3 || ctx.desc.split("\n").some((l) => LIST_LINE.test(l));
    structure = {
      id: "description_layout",
      label: "Description layout",
      value: n === 0 ? 0 : n < 60 ? 1 : structured ? 1 : 0.35,
      weight: 1,
      detail: n === 0 ? "The description is empty." : n < 60 ? "Short enough to scan." : structured ? "Broken into paragraphs or lists." : "One long block of text.",
      core: true,
      rec: n === 0 ? undefined : { title: "Break the description into short sections", detail: "It reads as one block of text. Use short paragraphs or a list so buyers can find details quickly." },
    };
  }
  return buildScore(ctx, "visual_hierarchy", SUB_SCORE_LABELS.visual_hierarchy, [photos, structure], {
    insufficient: "add the photo count or a description to assess visual hierarchy.",
  });
}

const OBJECTION_TOPICS: Array<{ id: string; label: string; weight: number; test: (ctx: Ctx) => boolean }> = [
  { id: "size", label: "size or dimensions", weight: 1, test: hasDimensions },
  {
    id: "included",
    label: "what's included",
    weight: 1,
    test: (c) => /\b(?:includes?|included|in the box|comes with|pack of|set of|contents?|\d+\s?x\s|\d+\s?(?:pcs|pieces|pack))\b/i.test(c.allText) || c.specifics.some(([k]) => /included|number in pack|unit quantity/i.test(k)),
  },
  { id: "materials", label: "materials or specifications", weight: 1, test: (c) => /\b(?:made (?:of|from)|material|stainless|cotton|plastic|aluminium|wood|leather|glass|steel|silicone)\b/i.test(c.allText) || c.specifics.some(([k]) => /material|model|type/i.test(k)) },
  { id: "compatibility", label: "compatibility or fit", weight: 0.5, test: (c) => /\b(?:compatible|fits|suitable for|works with|designed for)\b/i.test(c.allText) || c.specifics.some(([k]) => /compatible/i.test(k)) },
  { id: "condition", label: "condition", weight: 0.75, test: (c) => !!c.d.condition?.trim() || /\b(?:condition|brand new|unused|sealed|boxed|refurbished|pre-?owned)\b/i.test(c.copy) },
  { id: "usage", label: "how to use or care for it", weight: 0.5, test: (c) => /\b(?:how to|instructions?|care|wash|clean|charg(?:e|ing)|battery|batteries|power(?:ed)?|assembly|install)\b/i.test(c.allText) },
];

function objectionHandling(ctx: Ctx): Built {
  const known = ctx.desc !== null || ctx.bullets.length > 0;
  const factors: Factor[] = OBJECTION_TOPICS.map((t) => {
    if (!known) return { id: t.id, label: `Answers ${t.label}`, value: null, weight: t.weight, detail: "No description or key points provided.", core: true };
    const ok = t.test(ctx);
    return { id: t.id, label: `Answers ${t.label}`, value: ok ? 1 : 0, weight: t.weight, detail: ok ? "Covered." : `Not covered — buyers often ask about ${t.label}.`, core: true };
  });
  const missing = OBJECTION_TOPICS.filter((t, i) => factors[i].value === 0).map((t) => t.label);
  return buildScore(ctx, "objection_handling", SUB_SCORE_LABELS.objection_handling, factors, {
    insufficient: "add a description or key points to assess which buyer questions are answered.",
    extraRecs: (score) =>
      score !== null && score < 75 && missing.length
        ? [{ title: "Answer common questions up front", detail: `Not covered yet: ${missing.join(", ")}. Add them from the product's real details — leave out anything you don't know rather than guessing.` }]
        : [],
  });
}

function deliveryConfidence(ctx: Ctx): Built {
  const days = num(ctx.d.dispatchDays);
  const dispatch: Factor =
    days === null
      ? { id: "dispatch", label: "Dispatch time", value: null, weight: 1, detail: "Dispatch time not provided.", core: true, rec: { title: "Set your dispatch time", detail: "Buyers look for how quickly an item will be sent. Set a dispatch time you can reliably meet.", whenUnknown: true, priority: "low" } }
      : {
          id: "dispatch",
          label: "Dispatch time",
          value: days <= 1 ? 1 : days <= 2 ? 0.8 : days <= 3 ? 0.6 : days <= 5 ? 0.4 : 0.2,
          weight: 1,
          detail: days <= 1 ? "Same or next working day." : `${days} working days.`,
          core: true,
          rec: { title: "Shorten your dispatch time if you can keep to it", detail: `Dispatch takes ${days} working days. A faster handling time that you can reliably meet reassures buyers.`, below: 0.7 },
        };
  const tracked = ctx.d.trackedPostage;
  const trackedF: Factor =
    tracked === null || tracked === undefined
      ? { id: "tracked", label: "Tracked postage", value: null, weight: 0.8, detail: "Not stated whether postage is tracked.", core: true, rec: { title: "State whether postage is tracked", detail: "Tracked delivery reassures buyers and protects you if a parcel goes missing.", whenUnknown: true, priority: "low" } }
      : {
          id: "tracked",
          label: "Tracked postage",
          value: tracked ? 1 : 0.45,
          weight: 0.8,
          detail: tracked ? "Tracked." : "Untracked.",
          core: true,
          rec: { title: "Use tracked postage", detail: "Tracked delivery reassures buyers and protects you if a parcel goes missing." },
        };
  const loc = ctx.location;
  const location: Factor =
    loc === null
      ? { id: "location", label: "Item location", value: null, weight: 0.8, detail: "Item location not provided.", core: true, rec: { title: "Set the item location", detail: "Buyers check where an item ships from. Set it to where the item is actually dispatched from.", whenUnknown: true, priority: "medium" } }
      : {
          id: "location",
          label: "Item location",
          value: isGB(loc) ? 1 : 0.45,
          weight: 0.8,
          detail: isGB(loc) ? "Ships from within the UK." : `Ships from ${loc} — buyers expect longer delivery.`,
          core: true,
          rec: { title: "Give realistic delivery times", detail: `The item ships from ${loc}. State realistic delivery times so buyers know what to expect.` },
        };
  return buildScore(ctx, "delivery_confidence", SUB_SCORE_LABELS.delivery_confidence, [dispatch, trackedF, location], {
    insufficient: "add dispatch time, tracking or item location to assess delivery confidence.",
  });
}

function returnConfidence(ctx: Ctx): Built {
  const ret = ctx.d.returnsAccepted;
  if (ret === null || ret === undefined) {
    return buildScore(ctx, "return_confidence", SUB_SCORE_LABELS.return_confidence, [{ id: "returns_accepted", label: "Returns accepted", value: null, weight: 1.2, detail: "Returns policy not provided.", core: true }], {
      insufficient: "add your returns policy to assess return confidence.",
      unknownRecs: [{ title: "State your returns policy", detail: "Add whether you accept returns, the return window and who pays return postage.", priority: "medium" }],
    });
  }
  const factors: Factor[] = [
    {
      id: "returns_accepted",
      label: "Returns accepted",
      value: ret ? 1 : 0.1,
      weight: 1.2,
      detail: ret ? "Returns accepted." : "No returns.",
      core: true,
      rec: {
        title: "Accept returns",
        detail: "Listings that accept returns feel lower-risk to buyers. If you sell as a business, UK distance-selling rules generally give buyers a 14-day right to cancel anyway.",
        priority: "high",
      },
    },
  ];
  if (ret) {
    const window = num(ctx.d.returnWindowDays);
    factors.push(
      window === null
        ? { id: "window", label: "Return window", value: null, weight: 1, detail: "Return window not provided." }
        : {
            id: "window",
            label: "Return window",
            value: window >= 60 ? 1 : window >= 30 ? 0.85 : window >= 14 ? 0.55 : 0.3,
            weight: 1,
            detail: `${window} days.`,
            rec: { title: "Offer at least a 30-day return window", detail: `${window} days now. 30 days is widely used on eBay UK; 60 days signals extra confidence.`, below: 0.8 },
          },
    );
    const free = ctx.d.freeReturns;
    factors.push(
      free === null || free === undefined
        ? { id: "free_returns", label: "Free returns", value: null, weight: 0.7, detail: "Not stated who pays return postage." }
        : {
            id: "free_returns",
            label: "Free returns",
            value: free ? 1 : 0.5,
            weight: 0.7,
            detail: free ? "Free returns." : "Buyer pays return postage.",
            rec: { title: "Consider free returns", detail: "If your margin allows, free returns remove one of the biggest hesitations buyers have.", priority: "low" },
          },
    );
  }
  return buildScore(ctx, "return_confidence", SUB_SCORE_LABELS.return_confidence, factors, { insufficient: "add your returns policy to assess return confidence." });
}

// ---------------------------------------------------------------------------
// Search visibility (kept separate from conversion psychology)
// ---------------------------------------------------------------------------

const GTIN_KEYS = ["EAN", "UPC", "ISBN", "GTIN", "Barcode"];

function searchVisibility(ctx: Ctx): Built {
  const W = SEARCH_VISIBILITY_WEIGHTS;
  const terms = ctx.m ? marketTitleTerms(ctx.m.competitorTitles) : [];
  let relevance: Factor;
  if (!ctx.hasTitle || !terms.length) {
    relevance = {
      id: "title_relevance",
      label: "Title relevance to market terms",
      value: null,
      weight: W.title_relevance,
      detail: !ctx.hasTitle ? "No title yet." : "Not enough comparable listings to identify common search terms.",
      core: true,
      market: true,
    };
  } else {
    const own = new Set(words(ctx.title));
    const covered = terms.filter((t) => own.has(t.term));
    const missing = terms.filter((t) => !own.has(t.term)).map((t) => t.term);
    const coverage = covered.length / terms.length;
    relevance = {
      id: "title_relevance",
      label: "Title relevance to market terms",
      value: clamp01(coverage / 0.7),
      weight: W.title_relevance,
      detail: `Uses ${covered.length} of ${terms.length} terms common in comparable listings${missing.length ? `; not used: ${quoteList(missing)}` : ""}${ctx.m?.isDemo ? " (demo market data)" : ""}.`,
      core: true,
      market: true,
      rec: {
        title: "Use the terms buyers search for — where they are accurate",
        detail: `Terms common in comparable listings that your title doesn't use: ${quoteList(missing)}. Add only those that genuinely describe your item, and never add unrelated terms or other brands.`,
        below: 0.75,
      },
    };
  }

  const common = commonAspectKeys(ctx.m);
  let aspects: Factor;
  if (!ctx.hasTitle) {
    aspects = { id: "item_specifics", label: "Item specifics completeness", value: null, weight: W.item_specifics, detail: "No title yet.", core: true };
  } else if (common.length) {
    const have = new Set(ctx.specifics.map(([k]) => k.toLowerCase()));
    const missing = common.filter((k) => !have.has(k.toLowerCase()));
    const coverage = (common.length - missing.length) / common.length;
    aspects = {
      id: "item_specifics",
      label: "Item specifics completeness",
      value: coverage,
      weight: W.item_specifics,
      detail: `${common.length - missing.length} of ${common.length} item specifics commonly filled by comparable listings${missing.length ? `; missing: ${quoteList(missing)}` : ""}.`,
      core: true,
      market: true,
      rec: { title: "Complete the item specifics buyers filter by", detail: `Commonly filled by comparable listings but missing from yours: ${quoteList(missing, 8)}. Fill in only values you know are correct.`, below: 0.8 },
    };
  } else {
    const n = ctx.specifics.length;
    aspects = {
      id: "item_specifics",
      label: "Item specifics completeness",
      value: n === 0 ? 0 : n <= 2 ? 0.3 : n <= 4 ? 0.5 : n <= 7 ? 0.75 : 1,
      weight: W.item_specifics,
      detail: `${plural(n, "item specific")} filled (no competitor specifics to compare with).`,
      core: true,
      rec: { title: "Complete the item specifics buyers filter by", detail: `${plural(n, "item specific")} filled. Complete every one that applies, with values you know are correct.`, below: 0.75 },
    };
  }

  let identifiers: Factor;
  if (!ctx.hasTitle) {
    identifiers = { id: "identifiers", label: "Product identifiers", value: null, weight: W.identifiers, detail: "No title yet.", core: true };
  } else {
    const gtin = specific(ctx, ...GTIN_KEYS);
    const mpn = specific(ctx, "MPN", "Manufacturer Part Number");
    const brand = specific(ctx, "Brand");
    const value = (gtin ? 0.5 : 0) + (mpn ? 0.25 : 0) + (brand ? 0.25 : 0);
    const missing = [gtin ? null : "EAN/UPC", mpn ? null : "MPN", brand ? null : "Brand"].filter((x): x is string => x !== null);
    const notApplicable = [gtin, mpn, brand].filter((x) => x !== null && NOT_APPLICABLE.test(x)).length;
    identifiers = {
      id: "identifiers",
      label: "Product identifiers",
      value,
      weight: W.identifiers,
      detail: missing.length ? `Missing: ${missing.join(", ")}.` : `EAN/UPC, MPN and Brand provided${notApplicable ? ` (${notApplicable} marked "Does not apply")` : ""}.`,
      core: true,
      rec: { title: "Add product identifiers", detail: `Missing: ${missing.join(", ")}. Add the product's real EAN/UPC and MPN if it has them; use "Does not apply" only when it genuinely has none.`, below: 0.75 },
    };
  }

  const pr = priceRatio(ctx);
  const price: Factor = !pr
    ? { id: "competitive_price", label: "Competitive total price", value: null, weight: W.competitive_price, detail: ctx.price === null ? "Price not provided." : "No market median price to compare with.", market: true }
    : {
        id: "competitive_price",
        label: "Competitive total price",
        value: pr.ratio <= 1 ? 1 : pr.ratio <= 1.05 ? 0.85 : pr.ratio <= 1.15 ? 0.6 : pr.ratio <= 1.3 ? 0.35 : 0.15,
        weight: W.competitive_price,
        detail: `${formatMoney(pr.total, ctx.cur)} vs market median ${formatMoney(pr.median, ctx.cur)}${pr.includesPostage ? "" : " (postage unknown)"}.`,
        market: true,
      };
  const post = ctx.postage;
  const postage: Factor =
    post === null
      ? { id: "postage_cost", label: "Postage cost", value: null, weight: W.postage_cost, detail: "Postage price not provided." }
      : {
          id: "postage_cost",
          label: "Postage cost",
          value: post === 0 ? 1 : ctx.price !== null && ctx.price + post > 0 ? (post / (ctx.price + post) <= 0.1 ? 0.7 : post / (ctx.price + post) <= 0.25 ? 0.5 : 0.25) : 0.5,
          weight: W.postage_cost,
          detail: post === 0 ? "Free postage." : `Postage ${formatMoney(post, ctx.cur)}.`,
        };
  const ret = ctx.d.returnsAccepted;
  const returns: Factor =
    ret === null || ret === undefined
      ? { id: "returns_offered", label: "Returns offered", value: null, weight: W.returns_offered, detail: "Returns policy not provided." }
      : { id: "returns_offered", label: "Returns offered", value: ret ? 1 : 0.2, weight: W.returns_offered, detail: ret ? "Returns accepted." : "No returns." };

  const built = buildScore(ctx, "search_visibility", "Search visibility", [relevance, titleLengthFactor(ctx, W.title_length, false), aspects, identifiers, price, postage, returns], {
    minKnown: 2,
    insufficient: "add a title and item specifics to assess search visibility signals.",
  });
  built.score.summary = `${built.score.summary} Signals commonly associated with visibility — not eBay's ranking formula.`;
  return built;
}

// ---------------------------------------------------------------------------
// Conversion psychology and the public entry point
// ---------------------------------------------------------------------------

function conversionPsychology(subScores: ExplainedScore[], ctx: Ctx): ExplainedScore {
  const withData = subScores.filter((s): s is ExplainedScore & { score: number } => s.score !== null);
  const totalW = withData.reduce((s, x) => s + CONVERSION_WEIGHTS[x.key as SubScoreKey], 0);
  const reasons: Reason[] = subScores.map((s) => {
    const w = CONVERSION_WEIGHTS[s.key as SubScoreKey];
    return s.score === null
      ? { label: s.label, detail: `INSUFFICIENT DATA — not included (base weight ${Math.round(w * 100)}%).`, impact: "neutral" as Impact }
      : { label: s.label, detail: `${s.score}/100 at ${Math.round((w / (totalW || 1)) * 100)}% weight.`, impact: s.score >= 70 ? "positive" : s.score < 45 ? "negative" : "neutral", weight: Math.round((w / (totalW || 1)) * 100) / 100, source: "user" };
  });
  const label = "Conversion psychology";
  if (withData.length < MIN_SUBSCORES_FOR_CONVERSION || totalW <= 0) {
    const why = `only ${withData.length} of ${subScores.length} behavioural sub-scores could be assessed (at least ${MIN_SUBSCORES_FOR_CONVERSION} needed). Fill in more of the draft — price, postage, returns, photos and description.`;
    return { key: "conversion_psychology", label, score: null, direction: "higher-better", summary: `INSUFFICIENT DATA — ${why}`, reasons, confidence: insufficient(why) };
  }
  const score = Math.round(withData.reduce((s, x) => s + CONVERSION_WEIGHTS[x.key as SubScoreKey] * x.score, 0) / totalW);
  const usesMarket = withData.some((s) => s.reasons.some((r) => r.source === "cached" || r.source === "demo"));
  const confidence = computeConfidence({
    freshnessHours: usesMarket ? null : 0,
    supportingPoints: withData.length,
    pointsForFullSupport: subScores.length,
    minimumPoints: MIN_SUBSCORES_FOR_CONVERSION,
    providerReliability: usesMarket ? Math.min(ctx.draftReliability, ctx.marketReliability) : ctx.draftReliability,
  });
  confidence.reasons.unshift(`${withData.length} of ${subScores.length} sub-scores had enough data`);
  const weakest = [...withData].sort((a, b) => a.score - b.score)[0];
  const summary = `${band(score)}. Weighted across ${withData.length} of ${subScores.length} sub-scores${withData.length < subScores.length ? " (weights re-balanced over those with data)" : ""}${weakest && weakest.score < 60 ? `; weakest: ${weakest.label.toLowerCase()}` : ""}.`;
  return { key: "conversion_psychology", label, score, direction: "higher-better", summary, reasons, confidence };
}

const PRIORITY_ORDER: Record<RecommendationPriority, number> = { high: 0, medium: 1, low: 2 };
const MAX_RECOMMENDATIONS = 15;

/**
 * Behavioural analysis of the user's own listing draft: a CONVERSION PSYCHOLOGY SCORE
 * built from 13 explained sub-scores, a separate SEARCH VISIBILITY score, ethical
 * recommendations and warnings about dark patterns in the draft text.
 */
export function analyseBehaviour(draft: ListingDraft, market: MarketContext | null): BehaviouralAnalysis {
  const ctx = buildCtx(draft, market);
  const builds: Built[] = [
    attentionHierarchy(ctx),
    cognitiveFluency(ctx),
    trust(ctx),
    perceivedValue(ctx),
    riskReduction(ctx),
    socialProof(ctx),
    choiceEase(ctx),
    pricePresentation(ctx),
    informationClarity(ctx),
    visualHierarchy(ctx),
    objectionHandling(ctx),
    deliveryConfidence(ctx),
    returnConfidence(ctx),
  ];
  const subScores = builds.map((b) => b.score);
  const visibility = searchVisibility(ctx);
  const areaWeight = (area: string) => (area in CONVERSION_WEIGHTS ? CONVERSION_WEIGHTS[area as SubScoreKey] : 0.1);

  const seen = new Set<string>();
  const recommendations = [...builds.flatMap((b) => b.recs), ...visibility.recs]
    .filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      // Hard guardrail: nothing that recommends a banned tactic ever leaves this module.
      return violatesGuardrails(`${r.title}. ${r.detail}`).length === 0;
    })
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || areaWeight(b.area) - areaWeight(a.area) || a.id.localeCompare(b.id))
    .slice(0, MAX_RECOMMENDATIONS);

  return {
    conversionPsychology: conversionPsychology(subScores, ctx),
    subScores,
    searchVisibility: visibility.score,
    recommendations,
    warnings: ctx.warnings,
    disclaimer: BEHAVIOURAL_DISCLAIMER,
  };
}
