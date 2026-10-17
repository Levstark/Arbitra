import { STOPWORDS } from "@/lib/intelligence/core";
import type { SeasonalView } from "@/lib/intelligence/seasonal";
import type { AnalystIntent, AnalystMode } from "./types";

/**
 * Query planner (pure): classifies the question, resolves the products / sellers / seasonal
 * events / conversation references it mentions, and selects the structured tools to run.
 *
 * It is deliberately rule-based and inspectable — the same question always produces the same
 * plan — so the analyst stays useful without any language model. Requests for facts Arbitra
 * cannot know (exact competitor sales, forecasts, private seller data…) are flagged as
 * `factRequests` so the answer states they are unavailable instead of inventing them.
 */

export const ANALYST_TOOL_IDS = [
  "getProductIntelligence",
  "compareProducts",
  "getSellerIntelligence",
  "compareSellers",
  "getMarketPulse",
  "getSeasonalOpportunities",
  "getProfitAnalysis",
  "getProductRisks",
  "getReviewIntelligence",
  "getListingPsychology",
  "getCreativeRecommendations",
  "getOwnBusinessPerformance",
  "getHistoricalChanges",
  "getBrowserEvidence",
  "getImportedEvidence",
  "getWatchlist",
  "searchProducts",
  "searchSellers",
  "getSignals",
  "getExternalEvidence",
  "getOpportunityRadar",
] as const;
export type AnalystToolId = (typeof ANALYST_TOOL_IDS)[number];

// ---------------------------------------------------------------------------
// Inputs / outputs
// ---------------------------------------------------------------------------

export interface CatalogProduct {
  productId: string;
  title: string;
  sourceProductId?: string | null;
  category?: string | null;
  seasonalEventIds?: string[];
}

export interface CatalogSeller {
  sellerKey: string;
  username: string;
}

/** A previous turn of the conversation, as stored (structured summary only). */
export interface ConversationTurn {
  at: string;
  intent: string | null;
  productIds: string[];
  sellerKeys: string[];
  verdict?: string | null;
}

export interface PlannerInput {
  question: string;
  mode: AnalystMode;
  now: Date;
  catalog: { products: CatalogProduct[]; sellers: CatalogSeller[] };
  history?: ConversationTurn[];
  /** The user's recent analyst turns across ALL their conversations (for "yesterday" / "earlier"). */
  recentHistory?: ConversationTurn[];
  /** Products / sellers the UI pinned to this question (e.g. opened from a product page). */
  contextProductIds?: string[];
  contextSellerKeys?: string[];
}

export type FactRequestType =
  | "SALES_VOLUME"
  | "FORECAST"
  | "COMPETITOR_PRIVATE"
  | "REVIEWS_TO_SALES"
  | "TRENDS_TO_SALES"
  | "AMAZON_VOLUME"
  | "SOLD_PRICE"
  | "LIVE_DATA"
  | "SEARCH_VOLUME"
  | "SOCIAL_TO_SALES"
  | "NEWS_TO_DEMAND"
  | "REGISTRATION_TO_TRUST";

export interface FactRequest {
  type: FactRequestType;
  /** own = about the user's own store; market = about competitors / the marketplace. */
  subject: "own" | "market";
  phrase: string;
}

export interface ResolvedReference {
  phrase: string;
  via: "context" | "conversation" | "seasonal" | "title" | "identifier" | "username";
  resolved: boolean;
  note: string;
}

export interface AnalystPlan {
  question: string;
  intent: AnalystIntent;
  requestedMode: AnalystMode;
  mode: AnalystMode;
  rule: string;
  /** 0–1 how sure the classifier is (keyword evidence). */
  certainty: number;
  tools: AnalystToolId[];
  productIds: string[];
  sellerKeys: string[];
  seasonal: { eventIds: string[]; view: SeasonalView } | null;
  references: ResolvedReference[];
  factRequests: FactRequest[];
  needs: { product: boolean; products2: boolean; seller: boolean; sellers2: boolean };
  ambiguities: string[];
  /** The user asked about themselves ("my store", "me"). */
  aboutOwnStore: boolean;
}

// ---------------------------------------------------------------------------
// Intent rules (ordered; the highest score wins, earlier rules break ties)
// ---------------------------------------------------------------------------

interface IntentRule {
  intent: AnalystIntent;
  id: string;
  patterns: RegExp[];
  weight?: number;
}

const RULES: IntentRule[] = [
  { intent: "IMPROVE_SCORE", id: "improve", weight: 3, patterns: [/\bwhat would (make|it take|need to change)\b/, /\b(become|turn into|get to|reach) (a )?(strong )?sell\b/, /\bchange your mind\b/, /\bmake (this|the|its|my) (score|opportunity|verdict)\b.*\b(higher|better|improve)\b/, /\b(raise|improve|increase) (the |this |its )?(score|opportunity|verdict|confidence)\b/, /\bscore higher\b/] },
  { intent: "EXPLAIN_VERDICT", id: "explain", weight: 3, patterns: [/\bwhy (is|was|does|did)\b.*\b(marked|classed|classified|rated|scored|labelled|labeled|flagged|a sell|an avoid|sell|avoid|investigate|high risk|watch|insufficient)\b/, /^\s*why\??\s*$/, /^\s*(show|see|give me) (the )?(evidence|sources|proof)\b/, /\bexplain (the |this |its )?(verdict|score|classification|rating|recommendation)\b/] },
  { intent: "WHAT_CHANGED", id: "changed", weight: 3, patterns: [/\bwhat('s| has| have)? changed\b/, /\bsince (my |the )?(last|previous) (analysis|check|look|scan|time)\b/, /\bcompare (it |this )?(against|with|to) (the )?(previous|last|earlier) (analysis|observation|check)\b/, /\bany changes\b/] },
  { intent: "MISSING_EVIDENCE", id: "missing", weight: 3, patterns: [/\b(what|which) (evidence|data|information|info)\b.*\b(missing|lack|need|without|gaps?)\b/, /\bmissing (evidence|data|information)\b/, /\bevidence gaps?\b/, /\bwhat (else )?do i need to know\b/, /\bbefore (making|i make) (this|a|the) decision\b/] },
  { intent: "SELLER_VS_ME", id: "seller-vs-me", weight: 3, patterns: [/\b(doing|does|do) (better|worse) than (me|us|my store|mine)\b/, /\bbetter than me\b/, /\b(vs|versus|against|compared (to|with)) (me|my store|my shop|mine)\b/, /\bhow do i compare\b/, /\b(beat|beating|outsell|outselling) me\b/] },
  { intent: "COMPARE_SELLERS", id: "compare-sellers", weight: 2, patterns: [/\bcompare\b.*\bsellers?\b/, /\bsellers?\b.*\bcompar/, /\bwhich seller is (stronger|better|bigger|more)\b/] },
  { intent: "SELLER_ANALYSIS", id: "seller", weight: 2, patterns: [/\b(analy[sz]e|assess|profile|dossier|look at|tell me about|research)\b.*\bseller\b/, /\bseller\b.*\b(strength|threat|strategy|pricing|doing|behaviour|behavior|activity)\b/, /\bwho is this seller\b/, /\bthis seller\b/, /\bsellers? (getting|becoming) stronger\b/, /\bstrongest sellers?\b/] },
  { intent: "COMPARE_PRODUCTS", id: "compare-products", weight: 2, patterns: [/\bcompare\b/, /\b(which|what) is (better|stronger|best)\b.*\b(or|vs|versus)\b/, /\b(vs|versus)\b/, /\bhead to head\b/] },
  { intent: "MOMENTUM_DOWN", id: "momentum-down", weight: 3, patterns: [/\b(losing|lost|declining|falling|fading|slowing|dropping) (momentum|interest|demand|steam)\b/, /\bmomentum\b.*\b(down|losing|falling|declin)/, /\b(cooling|cooled) (off|down)\b/] },
  { intent: "MOMENTUM_UP", id: "momentum-up", weight: 2, patterns: [/\b(gaining|building|growing|rising|picking up|increasing) (momentum|interest|demand|traction)\b/, /\bmomentum\b/, /\btrending( up)?\b/, /\b(heating|warming) up\b/] },
  { intent: "DEMAND_VS_COMPETITION", id: "demand-competition", weight: 3, patterns: [/\b(strong|high|good) demand\b.*\b(weak|low|little|less|few) (competition|competitors|sellers)\b/, /\b(low|weak|little) competition\b.*\b(demand)\b/, /\bdemand\b.*\bcompetition\b/, /\bunder-?served\b/, /\bgaps? in the market\b/] },
  { intent: "MARGIN_VS_RISK", id: "margin-risk", weight: 3, patterns: [/\b(good|high|strong|great|healthy) (margins?|profits?)\b.*\b(risk|risky|unacceptable)\b/, /\b(margins?|profits?)\b.*\bbut\b.*\brisk/, /\brisk\b.*\b(versus|vs|against|but)\b.*\b(margin|profit)\b/] },
  { intent: "SUPPLIER_CHANGES", id: "supplier", weight: 3, patterns: [/\bsupplier\b.*\b(price|cost)s?\b.*\b(change|changes|changed|rise|rises|drop|drops|increase|decrease|moved|matter)\b/, /\bsupplier (price )?changes?\b/, /\b(cost|price) (rises|increases|drops) from (my |the )?suppliers?\b/, /\bsupplier (stock|out of stock|delivery)\b/] },
  { intent: "REVIEW_PAIN_POINTS", id: "reviews", weight: 3, patterns: [/\breviews?\b.*\b(pain points?|complain|complaints|problems?|issues?|recurring|reveal|say|negative|themes?)\b/, /\b(pain points?|recurring complaints?|customer complaints?)\b/, /\bwhat do (buyers|customers) (hate|dislike|complain)\b/] },
  { intent: "IMAGE_CONCEPTS", id: "images", weight: 3, patterns: [/\b(image|images|photo|photos|picture|pictures|shot|shots|creative|visual)s?\b.*\b(concept|concepts|ideas?|improve|better|trust|click|ctr)\b/, /\bimage concepts?\b/, /\bwhat (photos|images|pictures) should\b/] },
  { intent: "TITLE_STRUCTURE", id: "title", weight: 3, patterns: [/\btitles?\b.*\b(structure|write|improve|better|optimi[sz]e|order|keywords?|word)\b/, /\b(structure|write|improve|optimi[sz]e) (this |my |the )?titles?\b/, /\bwhat should (the|my) title\b/] },
  { intent: "DESCRIPTION_WEAKNESSES", id: "description", weight: 3, patterns: [/\bdescriptions?\b.*\b(weak|weakness|weaknesses|improve|better|missing|wrong|problems?|issues?|fix)\b/, /\b(weak|weaknesses|improve|fix) (in )?(this |my |the )?descriptions?\b/, /\b(weak|weakness|weaknesses|problems?|issues?|gaps?)\b.*\bdescriptions?\b/] },
  { intent: "LISTING_PSYCHOLOGY", id: "psychology", weight: 3, patterns: [/\bpsycholog/, /\bpersuasi/, /\b(listing|listings)\b.*\b(stronger|convert|conversion|trust|better|improve)\b/, /\b(conversion|trust) (signals?|improvements?)\b/, /\bmake (this|my|the) listing\b/] },
  { intent: "THREATS", id: "threats", weight: 3, patterns: [/\b(biggest |main |top |key )?threats?\b/, /\bwhat could go wrong\b/, /\bdangers?\b/, /\bvulnerab/] },
  { intent: "INVESTIGATE_TODAY", id: "today", weight: 3, patterns: [/\b(investigate|look at|check|focus on|work on|do) today\b/, /\btoday'?s (priorities|tasks|focus)\b/, /\bwhat needs (my )?attention\b/, /\bneeds? attention\b/, /\bwhat should i (do|check|look at)( first| now)?\??$/] },
  { intent: "NEEDS_RESEARCH", id: "research-more", weight: 3, patterns: [/\b(deserve|need|needs|worth|require|requires)\b.*\b(more )?research\b/, /\bresearch more\b/, /\bmore research\b/, /\bdig (deeper|into)\b/] },
  { intent: "AVOID_LIST", id: "avoid", weight: 2, patterns: [/\b(should|must) i avoid\b/, /\b(products?|items?) to avoid\b/, /\bwhich\b.*\bavoid\b/, /\bwhat\b.*\bavoid\b/, /\bavoid list\b/, /\bdon'?t sell\b/, /\bstay away from\b/] },
  { intent: "OWN_BUSINESS", id: "own", weight: 2, patterns: [/\bmy (store|shop|business|sales|revenue|orders|listings|best ?sellers?|performance|conversion|ads?|promoted)\b/, /\bhow (is|am) (my|i) (store|shop|business|doing)\b/, /\bhow am i doing\b/, /\bown store\b/, /\bseller hub\b/] },
  { intent: "SEASONAL", id: "seasonal", weight: 2, patterns: [/\bseason(al|s)?\b/, /\bprepare for\b/, /\b(next|coming) (month|quarter|few months)\b/, /\bfor (halloween|christmas|xmas|black friday|easter|valentine'?s?|mother'?s day|father'?s day|summer|winter|back to school|bonfire night|new year)\b/] },
  { intent: "PROFIT_ANALYSIS", id: "profit", weight: 2, patterns: [/\b(profit|profitable|margin|margins|roi|break[- ]?even|fees|how much (would|will|could) i (make|earn))\b/] },
  { intent: "RISK_ANALYSIS", id: "risk", weight: 2, patterns: [/\b(risk|risks|risky|vero|compliance|safety|returns? risk|ip issues?)\b/] },
  { intent: "TOP_OPPORTUNITIES", id: "top", weight: 2, patterns: [/\bwhat should i sell\b/, /\b(strongest|best|top|biggest|highest)\b.*\b(opportunit|products?|picks?|bets?)\b/, /\bopportunit/, /\bwhat (to|can i) sell\b/, /\bworth selling\b/] },
  { intent: "PRODUCT_VERDICT", id: "product", weight: 1, patterns: [/\bshould i (sell|stock|list|source|buy)\b/, /\b(analy[sz]e|assess|evaluate|review|tell me about|thoughts on|verdict on|opinion on)\b/, /\bis (this|it|the)\b.*\b(good|worth|viable|a good)\b/, /\bworth it\b/] },
  { intent: "HELP", id: "help", weight: 1, patterns: [/\bwhat can you (do|answer|help)\b/, /^\s*(help|hi|hello|hey)\b/, /\bhow do(es)? (this|you|the analyst) work\b/] },
];

// ---------------------------------------------------------------------------
// Fact-request guards (questions about facts Arbitra may not have)
// ---------------------------------------------------------------------------

const OWN_RE = /\b(i|me|my|mine|we|our|us)\b/;

const FACT_RULES: Array<{ type: FactRequestType; patterns: RegExp[] }> = [
  { type: "FORECAST", patterns: [/\bhow many (will|would|could|can) (i|we|it|they)\b/, /\b(will|would) (i|it|this|they) sell\b/, /\b(predict|forecast|projection|guarantee|guaranteed|definitely sell|certain to sell)\b/, /\bhow much will i (make|earn)\b/, /\bnext (month|week|year)'?s? sales\b/] },
  { type: "REVIEWS_TO_SALES", patterns: [/\breviews?\b.*\b(into|to|from|mean|means|imply|equal|equals|estimate|calculate|work out|translate)\b.*\b(sales|sold|units|orders)\b/, /\b(sales|sold|units)\b.*\bfrom (the )?(number of )?reviews?\b/] },
  { type: "TRENDS_TO_SALES", patterns: [/\b(google )?trends?\b.*\b(sales|sold|units|orders|buyers)\b/, /\bsearch interest\b.*\b(sales|sold|units|orders)\b/, /\b(searches|search volume)\b.*\b(into|to|mean|means|equal)\b.*\b(sales|sold|units)\b/] },
  { type: "SOCIAL_TO_SALES", patterns: [/\b(youtube|views?|likes|videos?|subscribers|influencers?)\b.*\b(sales|sold|units|orders|buyers|demand)\b/, /\b(sales|sold|units|demand)\b.*\bfrom (the )?(youtube|views|videos|likes)\b/, /\b(sales|sold|units|orders|demand)\b.*\b(youtube|youtube views|views|likes)\b/] },
  { type: "NEWS_TO_DEMAND", patterns: [/\b(news|articles?|headlines?|gdelt|press coverage|media coverage)\b.*\b(demand|sales|sold|units|orders)\b/, /\b(demand|sales|sold|units|orders)\b.*\b(news|headlines?|gdelt|press coverage|media coverage)\b/] },
  { type: "REGISTRATION_TO_TRUST", patterns: [/\b(companies house|registered company|company registration|company is registered|incorporated)\b.*\b(reliable|reliability|trustworthy|trust|legit|legitimate|safe|guarantee|guaranteed)\b/, /\b(reliable|trustworthy|legit|legitimate|safe)\b.*\b(companies house|because (it'?s|they'?re|it is) registered)\b/] },
  { type: "AMAZON_VOLUME", patterns: [/\bamazon\b.*\b(sales|sold|units|volume|bought|orders)\b/, /\b(sales|sold|units|bought|orders)\b.*\bamazon\b/, /\bbought in (the )?past month\b/, /\b(exact|precise|actual) (number|amount)\b.*\bbought\b/] },
  { type: "COMPETITOR_PRIVATE", patterns: [/\b(seller|competitor|they|their|his|her)('?s)?\b.*\b(revenue|turnover|income|earnings|profit|profits|net worth|conversion rate|real name|home address|address|phone|email)\b/, /\bhow much (does|do|did) (this |that |the )?(seller|competitor|they)\b.*\b(make|earn|turn over)\b/] },
  { type: "SEARCH_VOLUME", patterns: [/\b(how many|number of) (people|users|buyers|searches)\b.*\b(search|searched|searching|look|looking)\b/, /\b(monthly |exact )?search volume\b/] },
  { type: "LIVE_DATA", patterns: [/\b(right now|live|real[- ]time|at this moment|this minute)\b.*\b(price|prices|listings?|stock|sellers?)\b/, /\b(current|live) (ebay|amazon) (price|listings?)\b/] },
  { type: "SOLD_PRICE", patterns: [/\b(actual |real |exact )?sold prices?\b/, /\bwhat (did|does) (it|this|they) (actually )?sell for\b/, /\bprice (it|they) (actually )?sold\b/] },
  { type: "SALES_VOLUME", patterns: [/\bhow many\b.*\b(sold|sell|sales|units|orders|bought)\b/, /\b(exact|precise|actual|total|monthly|weekly|daily) (sales|units sold|sold quantity|number sold|sales volume)\b/, /\bsales (volume|figures|numbers|history)\b/, /\bunits sold\b/, /\bsold (quantity|quantities|history)\b/] },
];

// ---------------------------------------------------------------------------
// Seasonal events
// ---------------------------------------------------------------------------

const EVENT_PATTERNS: Array<{ id: string; re: RegExp }> = [
  { id: "halloween", re: /\bhallowe?en\b|\bspooky\b|\btrick or treat/ },
  { id: "christmas", re: /\bchristmas\b|\bxmas\b|\bfestive\b/ },
  { id: "black-friday", re: /\bblack friday\b|\bcyber monday\b/ },
  { id: "valentines", re: /\bvalentine/ },
  { id: "mothers-day", re: /\bmother'?s day\b|\bmothering sunday\b/ },
  { id: "fathers-day", re: /\bfather'?s day\b/ },
  { id: "easter", re: /\beaster\b/ },
  { id: "back-to-school", re: /\bback to school\b/ },
  { id: "freshers", re: /\bfreshers\b/ },
  { id: "summer", re: /\bsummer\b|\bheatwave\b/ },
  { id: "winter", re: /\bwinter\b/ },
  { id: "new-year", re: /\bnew year\b/ },
  { id: "bonfire-night", re: /\bbonfire\b|\bfireworks\b|\bguy fawkes\b/ },
  { id: "boxing-day", re: /\bboxing day\b/ },
  { id: "spring-garden", re: /\bspring\b/ },
  { id: "festival-camping", re: /\bfestival\b|\bcamping\b/ },
  { id: "wedding", re: /\bwedding\b/ },
];

function seasonalView(q: string, hasEvent: boolean): SeasonalView {
  if (/\b(next|coming) (90 days|quarter|three months|3 months|few months)\b/.test(q)) return "NEXT_90";
  if (/\bnext month\b|\b(next|coming) (60 days|two months|2 months)\b/.test(q)) return "NEXT_60";
  if (/\bthis month\b|\b(right )?now\b|\bthis week\b|\bnext 30 days\b/.test(q)) return "NEXT_30";
  return hasEvent ? "NEXT_90" : "NEXT_30";
}

// ---------------------------------------------------------------------------
// Entity resolution
// ---------------------------------------------------------------------------

const GENERIC = new Set([
  ...STOPWORDS,
  "product", "products", "item", "items", "seller", "sellers", "sell", "selling", "sold", "compare", "comparing", "analyse", "analyze",
  "should", "would", "could", "what", "which", "why", "how", "when", "who", "marked", "classed", "this", "that", "these", "those", "them",
  "listing", "listings", "title", "titles", "description", "image", "images", "price", "prices", "profit", "margin", "margins", "risk",
  "risks", "demand", "competition", "review", "reviews", "month", "today", "strong", "strongest", "weak", "best", "top", "worst",
  "between", "against", "versus", "does", "doing", "better", "than", "have", "has", "had", "make", "more", "most", "less", "much",
  "many", "about", "into", "over", "under", "some", "any", "there", "their", "they", "evidence", "score", "verdict", "avoid", "opportunity",
  "opportunities", "analysis", "analysed", "analyzed", "yesterday", "earlier", "previous", "last", "time", "store", "shop", "data",
  "pack", "set", "black", "white", "blue", "red", "green", "grey", "gray", "large", "small", "mini", "pro", "plus", "max",
  // seasonal event words describe a season, not one product ("my Halloween products")
  "halloween", "christmas", "xmas", "festive", "easter", "valentine", "valentines", "summer", "winter", "spring", "bonfire", "wedding", "festival",
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length >= 3 && !GENERIC.has(w) && !/^\d+$/.test(w));
}

const ASIN_RE = /\b(B0[A-Z0-9]{8})\b/gi;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

function matchProducts(q: string, catalog: CatalogProduct[]): Array<{ productId: string; via: "identifier" | "title"; score: number; title: string }> {
  const out = new Map<string, { productId: string; via: "identifier" | "title"; score: number; title: string }>();
  const ids = new Set((q.match(UUID_RE) ?? []).map((s) => s.toLowerCase()));
  const asins = new Set((q.match(ASIN_RE) ?? []).map((s) => s.toUpperCase()));
  for (const p of catalog) {
    if (ids.has(p.productId.toLowerCase()) || (p.sourceProductId && asins.has(p.sourceProductId.toUpperCase()))) out.set(p.productId, { productId: p.productId, via: "identifier", score: 100, title: p.title });
  }
  const qt = new Set(tokens(q));
  if (!qt.size) return [...out.values()];
  // document frequency across the catalogue: rare words identify a product on their own
  const df = new Map<string, number>();
  const titleTokens = catalog.map((p) => new Set(tokens(p.title)));
  for (const set of titleTokens) for (const t of set) df.set(t, (df.get(t) ?? 0) + 1);
  catalog.forEach((p, i) => {
    if (out.has(p.productId)) return;
    const shared = [...titleTokens[i]].filter((t) => qt.has(t));
    if (!shared.length) return;
    const rare = shared.filter((t) => (df.get(t) ?? 0) === 1 && t.length >= 5).length;
    const score = shared.length * 10 + rare * 5;
    if (shared.length >= 2 || rare >= 1) out.set(p.productId, { productId: p.productId, via: "title", score, title: p.title });
  });
  return [...out.values()].sort((a, b) => b.score - a.score);
}

/** Products sharing a single common word with the question (too weak to pick one — used to ask which). */
function weakCandidates(q: string, catalog: CatalogProduct[]): CatalogProduct[] {
  const qt = new Set(tokens(q).filter((t) => t.length >= 4));
  if (!qt.size) return [];
  return catalog.filter((p) => tokens(p.title).some((t) => qt.has(t)));
}

function matchSellers(q: string, sellers: CatalogSeller[]): CatalogSeller[] {
  const lower = q.toLowerCase();
  return sellers.filter((s) => {
    const u = s.username.toLowerCase();
    if (u.length < 3) return false;
    const esc = u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9_.-])@?${esc}($|[^a-z0-9_.-])`).test(lower);
  });
}

const DAY = 86_400_000;
const utcDay = (d: Date) => Math.floor(d.getTime() / DAY);

// ---------------------------------------------------------------------------
// Intent → mode / tools / needs
// ---------------------------------------------------------------------------

export const INTENT_MODE: Record<AnalystIntent, AnalystMode> = {
  TOP_OPPORTUNITIES: "MARKET",
  AVOID_LIST: "RISK",
  PRODUCT_VERDICT: "PRODUCT",
  EXPLAIN_VERDICT: "PRODUCT",
  COMPARE_PRODUCTS: "PRODUCT",
  SELLER_ANALYSIS: "SELLER",
  COMPARE_SELLERS: "SELLER",
  SELLER_VS_ME: "COMPETITOR",
  MOMENTUM_UP: "MARKET",
  MOMENTUM_DOWN: "MARKET",
  SEASONAL: "SEASONAL",
  DEMAND_VS_COMPETITION: "MARKET",
  MARGIN_VS_RISK: "PROFIT",
  SUPPLIER_CHANGES: "PROFIT",
  REVIEW_PAIN_POINTS: "REVIEW",
  LISTING_PSYCHOLOGY: "LISTING_PSYCHOLOGY",
  TITLE_STRUCTURE: "LISTING_PSYCHOLOGY",
  DESCRIPTION_WEAKNESSES: "LISTING_PSYCHOLOGY",
  IMAGE_CONCEPTS: "LISTING_PSYCHOLOGY",
  NEEDS_RESEARCH: "MARKET",
  MISSING_EVIDENCE: "PRODUCT",
  WHAT_CHANGED: "PRODUCT",
  INVESTIGATE_TODAY: "MARKET",
  THREATS: "RISK",
  OWN_BUSINESS: "OWN_BUSINESS",
  IMPROVE_SCORE: "PRODUCT",
  PROFIT_ANALYSIS: "PROFIT",
  RISK_ANALYSIS: "RISK",
  UNAVAILABLE_FACT: "PRODUCT",
  HELP: "AUTO",
};

/** Default intent when the user picked a mode but the question is open-ended. */
const MODE_DEFAULT_INTENT: Record<AnalystMode, AnalystIntent | null> = {
  AUTO: null,
  PRODUCT: "PRODUCT_VERDICT",
  SELLER: "SELLER_ANALYSIS",
  MARKET: "TOP_OPPORTUNITIES",
  SEASONAL: "SEASONAL",
  PROFIT: "PROFIT_ANALYSIS",
  RISK: "RISK_ANALYSIS",
  LISTING_PSYCHOLOGY: "LISTING_PSYCHOLOGY",
  REVIEW: "REVIEW_PAIN_POINTS",
  COMPETITOR: "THREATS",
  OWN_BUSINESS: "OWN_BUSINESS",
};

const PRODUCT_CORE: AnalystToolId[] = ["getProductIntelligence", "getImportedEvidence", "getBrowserEvidence", "getSignals"];

export const INTENT_TOOLS: Record<AnalystIntent, AnalystToolId[]> = {
  TOP_OPPORTUNITIES: ["searchProducts", "getMarketPulse", "getSeasonalOpportunities", "getWatchlist", "getExternalEvidence", "getOpportunityRadar"],
  AVOID_LIST: ["searchProducts", "getMarketPulse", "getProductRisks"],
  PRODUCT_VERDICT: [...PRODUCT_CORE, "getProfitAnalysis", "getProductRisks", "getReviewIntelligence", "getSeasonalOpportunities", "getHistoricalChanges", "getOwnBusinessPerformance", "getWatchlist", "getExternalEvidence"],
  EXPLAIN_VERDICT: [...PRODUCT_CORE, "getProfitAnalysis", "getProductRisks", "getReviewIntelligence", "getHistoricalChanges", "getExternalEvidence"],
  COMPARE_PRODUCTS: ["compareProducts", ...PRODUCT_CORE, "getProfitAnalysis", "getProductRisks", "getExternalEvidence"],
  SELLER_ANALYSIS: ["searchSellers", "getSellerIntelligence"],
  COMPARE_SELLERS: ["searchSellers", "compareSellers"],
  SELLER_VS_ME: ["searchSellers", "getSellerIntelligence", "getOwnBusinessPerformance"],
  MOMENTUM_UP: ["searchProducts", "getMarketPulse", "getSignals", "getHistoricalChanges"],
  MOMENTUM_DOWN: ["searchProducts", "getMarketPulse", "getSignals", "getHistoricalChanges"],
  SEASONAL: ["getSeasonalOpportunities", "searchProducts", "getMarketPulse", "getExternalEvidence"],
  DEMAND_VS_COMPETITION: ["searchProducts", "getMarketPulse", "getImportedEvidence"],
  MARGIN_VS_RISK: ["searchProducts", "getProfitAnalysis", "getProductRisks"],
  SUPPLIER_CHANGES: ["searchProducts", "getSignals", "getImportedEvidence", "getBrowserEvidence", "getProfitAnalysis", "getExternalEvidence"],
  REVIEW_PAIN_POINTS: ["searchProducts", "getReviewIntelligence", "getBrowserEvidence"],
  LISTING_PSYCHOLOGY: ["getProductIntelligence", "getListingPsychology", "getReviewIntelligence"],
  TITLE_STRUCTURE: ["getProductIntelligence", "getListingPsychology"],
  DESCRIPTION_WEAKNESSES: ["getProductIntelligence", "getListingPsychology", "getReviewIntelligence"],
  IMAGE_CONCEPTS: ["getProductIntelligence", "getCreativeRecommendations", "getReviewIntelligence"],
  NEEDS_RESEARCH: ["searchProducts", "getMarketPulse", "getImportedEvidence"],
  MISSING_EVIDENCE: [...PRODUCT_CORE, "getProfitAnalysis", "getReviewIntelligence", "getOwnBusinessPerformance", "getExternalEvidence"],
  WHAT_CHANGED: ["getHistoricalChanges", "getSignals", "getProductIntelligence"],
  INVESTIGATE_TODAY: ["searchProducts", "getMarketPulse", "getSignals", "getWatchlist", "getSeasonalOpportunities"],
  THREATS: ["searchProducts", "getMarketPulse", "getSignals", "getProductRisks", "searchSellers", "getExternalEvidence"],
  OWN_BUSINESS: ["getOwnBusinessPerformance", "getImportedEvidence"],
  IMPROVE_SCORE: [...PRODUCT_CORE, "getProfitAnalysis", "getProductRisks", "getReviewIntelligence"],
  PROFIT_ANALYSIS: ["getProductIntelligence", "getProfitAnalysis", "getImportedEvidence", "getBrowserEvidence", "getExternalEvidence"],
  RISK_ANALYSIS: ["getProductIntelligence", "getProductRisks", "getReviewIntelligence", "getSignals", "getBrowserEvidence", "getExternalEvidence"],
  UNAVAILABLE_FACT: ["getImportedEvidence", "getBrowserEvidence", "getOwnBusinessPerformance"],
  HELP: [],
};

const NEEDS_PRODUCT = new Set<AnalystIntent>(["PRODUCT_VERDICT", "EXPLAIN_VERDICT", "LISTING_PSYCHOLOGY", "TITLE_STRUCTURE", "DESCRIPTION_WEAKNESSES", "IMAGE_CONCEPTS", "MISSING_EVIDENCE", "IMPROVE_SCORE", "PROFIT_ANALYSIS", "RISK_ANALYSIS"]);

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export function normaliseQuestion(q: string): string {
  return q
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
}

export function detectFactRequests(question: string): FactRequest[] {
  const q = normaliseQuestion(question);
  const out: FactRequest[] = [];
  for (const rule of FACT_RULES) {
    for (const re of rule.patterns) {
      const m = q.match(re);
      if (!m) continue;
      // "how many have I sold" is about the user's own (verifiable) store data
      const own = OWN_RE.test(q) && !/\b(seller|competitor|they|their|amazon|market)\b/.test(q);
      // a forecast is always unavailable, even about the user's own store
      out.push({ type: rule.type, subject: rule.type === "FORECAST" ? "own" : own ? "own" : "market", phrase: m[0] });
      break;
    }
  }
  // SALES_VOLUME is implied by the more specific rules — keep only one sales request
  if (out.some((f) => f.type !== "SALES_VOLUME" && f.type !== "SOLD_PRICE" && f.type !== "LIVE_DATA" && f.type !== "COMPETITOR_PRIVATE")) {
    return out.filter((f) => f.type !== "SALES_VOLUME");
  }
  return out;
}

export function classifyQuestion(question: string, mode: AnalystMode = "AUTO"): { intent: AnalystIntent; rule: string; certainty: number } {
  const q = normaliseQuestion(question);
  let best: { intent: AnalystIntent; rule: string; score: number; order: number } | null = null;
  RULES.forEach((rule, order) => {
    const hits = rule.patterns.filter((re) => re.test(q)).length;
    if (!hits) return;
    const score = hits * (rule.weight ?? 1);
    if (!best || score > best.score || (score === best.score && order < best.order)) best = { intent: rule.intent, rule: rule.id, score, order };
  });
  const facts = detectFactRequests(q);
  const b = best as { intent: AnalystIntent; rule: string; score: number; order: number } | null;
  // a plain request for an unknowable/unavailable fact beats a weak generic match
  if (facts.length && (!b || b.score <= 2 || b.intent === "PRODUCT_VERDICT" || b.intent === "TOP_OPPORTUNITIES")) {
    const ownOnly = facts.every((f) => f.subject === "own" && (f.type === "SALES_VOLUME" || f.type === "SOLD_PRICE"));
    if (ownOnly) return { intent: "OWN_BUSINESS", rule: "fact-own", certainty: 0.7 };
    return { intent: "UNAVAILABLE_FACT", rule: `fact-${facts[0].type.toLowerCase()}`, certainty: 0.8 };
  }
  if (b) {
    // a chosen mode steers broad matches (e.g. "analyse this" in SELLER mode)
    if (mode !== "AUTO" && (b.intent === "PRODUCT_VERDICT" || b.intent === "HELP") && MODE_DEFAULT_INTENT[mode]) {
      return { intent: MODE_DEFAULT_INTENT[mode]!, rule: `mode-${mode.toLowerCase()}`, certainty: 0.6 };
    }
    return { intent: b.intent, rule: b.rule, certainty: Math.min(1, 0.45 + b.score * 0.15) };
  }
  if (mode !== "AUTO" && MODE_DEFAULT_INTENT[mode]) return { intent: MODE_DEFAULT_INTENT[mode]!, rule: `mode-${mode.toLowerCase()}`, certainty: 0.5 };
  return { intent: "PRODUCT_VERDICT", rule: "fallback", certainty: 0.2 };
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export function planQuery(input: PlannerInput): AnalystPlan {
  const q = normaliseQuestion(input.question);
  const history = [...(input.history ?? [])].sort((a, b) => a.at.localeCompare(b.at));
  // temporal references ("yesterday", "earlier") may point to any of the user's conversations
  const timeline = [...new Map([...(input.recentHistory ?? []), ...history].map((t) => [`${t.at}|${t.productIds.join(",")}|${t.sellerKeys.join(",")}`, t])).values()].sort((a, b) => a.at.localeCompare(b.at));
  const references: ResolvedReference[] = [];
  const ambiguities: string[] = [];
  const classified = classifyQuestion(q, input.mode);
  let { intent, rule } = classified;
  const { certainty } = classified;
  const factRequests = detectFactRequests(q);

  // ---- products ----
  const productIds: string[] = [];
  const addP = (id: string) => {
    if (!productIds.includes(id)) productIds.push(id);
  };
  for (const id of input.contextProductIds ?? []) if (input.catalog.products.some((p) => p.productId === id)) addP(id);
  if (productIds.length) references.push({ phrase: "selected product", via: "context", resolved: true, note: "Product pinned to this question" });

  const matched = matchProducts(q, input.catalog.products);
  const identifiers = matched.filter((m) => m.via === "identifier");
  for (const m of identifiers) {
    addP(m.productId);
    references.push({ phrase: m.title, via: "identifier", resolved: true, note: "Matched by id / ASIN" });
  }
  const byTitle = matched.filter((m) => m.via === "title");
  if (!matched.length && !(input.contextProductIds ?? []).length) {
    const weak = weakCandidates(q, input.catalog.products);
    if (weak.length >= 2 && weak.length <= 6) ambiguities.push(`Several of your products match: ${weak.map((c) => `“${c.title}”`).join(", ")}. Name one more precisely or open it from its product page.`);
  }
  if (byTitle.length) {
    const top = byTitle[0].score;
    const multi = intent === "COMPARE_PRODUCTS" || /\b(and|vs|versus|or)\b/.test(q);
    const chosen = multi ? byTitle.filter((m) => m.score >= 10).slice(0, 6) : byTitle.filter((m) => m.score === top).slice(0, 6);
    if (!multi && chosen.length > 1) ambiguities.push(`Several of your products match: ${chosen.map((c) => `“${c.title}”`).join(", ")}. Name one more precisely or open it from its product page.`);
    for (const c of chosen) {
      addP(c.productId);
      references.push({ phrase: c.title, via: "title", resolved: true, note: "Matched by title words" });
    }
  }

  // conversation references
  const lastWith = (pred: (t: ConversationTurn) => boolean) => [...history].reverse().find(pred) ?? null;
  const yesterdayRef = /\b(yesterday)\b/.test(q);
  const earlierRef = /\b(earlier|before|last time|previously|we (looked at|analysed|analyzed|discussed|compared)|we just)\b/.test(q);
  const pronounRef = /\b(this|that|the same) (product|item|one|listing|title|description)\b|\b(it|its)\b/.test(q);
  const pluralRef = /\b(these|those|them|both)\b/.test(q);

  if (!productIds.length && (yesterdayRef || earlierRef) && /\b(product|item|one|listing|analysis|analysed|analyzed)\b/.test(q)) {
    const now = utcDay(input.now);
    const turns = yesterdayRef ? timeline.filter((t) => utcDay(new Date(t.at)) === now - 1 && t.productIds.length) : (history.some((t) => t.productIds.length) ? history : timeline).filter((t) => t.productIds.length);
    const ids = yesterdayRef ? [...new Set(turns.flatMap((t) => t.productIds))] : (turns.at(-1)?.productIds ?? []);
    if (ids.length === 1 || (ids.length > 1 && (pluralRef || intent === "COMPARE_PRODUCTS"))) {
      ids.forEach(addP);
      references.push({ phrase: yesterdayRef ? "the product we analysed yesterday" : "the product from earlier", via: "conversation", resolved: true, note: `From this conversation (${ids.length} product${ids.length === 1 ? "" : "s"})` });
    } else if (ids.length > 1) {
      ambiguities.push(`More than one product came up ${yesterdayRef ? "yesterday" : "earlier"} in this conversation — name the one you mean.`);
      references.push({ phrase: yesterdayRef ? "yesterday" : "earlier", via: "conversation", resolved: false, note: `${ids.length} candidates` });
    } else {
      references.push({ phrase: yesterdayRef ? "yesterday" : "earlier", via: "conversation", resolved: false, note: "No product was analysed then in this conversation" });
    }
  }
  if (!productIds.length && (pronounRef || pluralRef || /^\s*why\??\s*$/.test(q) || /^(show|see|give me) (the )?evidence/.test(q))) {
    const last = lastWith((t) => t.productIds.length > 0);
    if (last) {
      (pluralRef ? last.productIds : last.productIds.slice(0, 1)).forEach(addP);
      references.push({ phrase: pluralRef ? "these products" : "this product", via: "conversation", resolved: true, note: "From the previous answer in this conversation" });
    }
  }

  // follow-ups that need a subject continue with the conversation's current product
  const namesAnother = [...q.matchAll(/\b(?:sell|stock|source|analy[sz]e|about|on|of|for|compare) (?:the|a|an|my|this|that|these) ([a-z0-9-]+)/g)].some((m) => !GENERIC.has(m[1]) && m[1].length >= 3);
  if (!productIds.length && !namesAnother && (NEEDS_PRODUCT.has(intent) || intent === "COMPARE_PRODUCTS")) {
    const last = lastWith((t) => t.productIds.length > 0);
    if (last && (intent !== "COMPARE_PRODUCTS" || last.productIds.length >= 2)) {
      (intent === "COMPARE_PRODUCTS" ? last.productIds : last.productIds.slice(0, 1)).forEach(addP);
      references.push({ phrase: "the product we were discussing", via: "conversation", resolved: true, note: "Continued from the previous answer in this conversation" });
    }
  }

  // ---- seasonal ----
  const eventIds = EVENT_PATTERNS.filter((e) => e.re.test(q)).map((e) => e.id);
  const seasonalAsked = intent === "SEASONAL" || eventIds.length > 0 || /\bnext month\b/.test(q);
  const seasonal = seasonalAsked ? { eventIds, view: seasonalView(q, eventIds.length > 0) } : null;
  if (seasonal && /\bmy\b/.test(q) && eventIds.length && !productIds.length) {
    const ids = input.catalog.products.filter((p) => (p.seasonalEventIds ?? []).some((e) => eventIds.includes(e))).map((p) => p.productId);
    references.push({ phrase: `my ${eventIds.join("/")} products`, via: "seasonal", resolved: ids.length > 0, note: ids.length ? `${ids.length} of your products fit this event by their own title/category keywords` : "None of your products' titles/categories match this event" });
  }
  if (eventIds.length && (intent === "TOP_OPPORTUNITIES" || intent === "PRODUCT_VERDICT")) {
    intent = "SEASONAL";
    rule = "seasonal-event";
  }

  // ---- sellers ----
  const sellerKeys: string[] = [];
  const addS = (k: string) => {
    if (!sellerKeys.includes(k)) sellerKeys.push(k);
  };
  for (const k of input.contextSellerKeys ?? []) if (input.catalog.sellers.some((s) => s.sellerKey === k)) addS(k);
  for (const s of matchSellers(q, input.catalog.sellers)) {
    addS(s.sellerKey);
    references.push({ phrase: s.username, via: "username", resolved: true, note: "Seller in your research" });
  }
  if (!sellerKeys.length && /\b(this|that|the same|these|those|the) sellers?\b/.test(q)) {
    const pool = earlierRef ? timeline : history;
    const preferCompared = /\bcompared?\b/.test(q);
    const last = [...pool].reverse().find((t) => t.sellerKeys.length > 0 && (!preferCompared || t.intent === "COMPARE_SELLERS")) ?? [...pool].reverse().find((t) => t.sellerKeys.length > 0) ?? null;
    if (last) {
      const plural = /\b(these|those|sellers)\b/.test(q);
      if (!plural && last.sellerKeys.length > 1 && last.intent === "COMPARE_SELLERS") {
        // "the seller I compared" after comparing several: don't guess which one
        ambiguities.push(`You compared ${last.sellerKeys.length} sellers earlier — name the one you mean.`);
        last.sellerKeys.forEach(addS);
      } else {
        (plural ? last.sellerKeys : last.sellerKeys.slice(0, 1)).forEach(addS);
      }
      references.push({ phrase: earlierRef ? "the seller from earlier" : "this seller", via: "conversation", resolved: true, note: earlierRef ? "From an earlier analyst answer" : "From the previous answer in this conversation" });
    } else if (earlierRef) {
      references.push({ phrase: "the seller from earlier", via: "conversation", resolved: false, note: "No seller was discussed earlier in this conversation" });
    }
  }
  // a seller named in a "compare" question means sellers, not products
  if (intent === "COMPARE_PRODUCTS" && sellerKeys.length >= 2 && productIds.length < 2) {
    intent = "COMPARE_SELLERS";
    rule = "compare-sellers-by-name";
  }
  if ((intent === "PRODUCT_VERDICT" || intent === "HELP") && sellerKeys.length && !productIds.length) {
    intent = sellerKeys.length >= 2 ? "COMPARE_SELLERS" : "SELLER_ANALYSIS";
    rule = "seller-named";
  }
  if (intent === "HELP" && productIds.length) {
    intent = "PRODUCT_VERDICT";
    rule = "product-named";
  }

  const needs = {
    product: NEEDS_PRODUCT.has(intent) && productIds.length === 0,
    products2: intent === "COMPARE_PRODUCTS" && productIds.length < 2,
    seller: (intent === "SELLER_ANALYSIS" || intent === "SELLER_VS_ME") && sellerKeys.length === 0,
    sellers2: intent === "COMPARE_SELLERS" && sellerKeys.length < 2,
  };
  const mode: AnalystMode = input.mode === "AUTO" ? INTENT_MODE[intent] : input.mode;
  let tools = [...INTENT_TOOLS[intent]];
  // product-scoped intents also look at the product's own store data when the user asks about "my"
  const aboutOwnStore = /\b(my store|my shop|my sales|my listing|my listings|my business|i sold|i've sold|i have sold|me)\b/.test(q);
  if (aboutOwnStore && !tools.includes("getOwnBusinessPerformance")) tools.push("getOwnBusinessPerformance");
  if (factRequests.length && !tools.includes("getImportedEvidence")) tools.push("getImportedEvidence");
  tools = [...new Set(tools)];

  return {
    question: input.question.trim().slice(0, 1000),
    intent,
    requestedMode: input.mode,
    mode,
    rule,
    certainty,
    tools,
    productIds: productIds.slice(0, 10),
    sellerKeys: sellerKeys.slice(0, 6),
    seasonal,
    references,
    factRequests,
    needs,
    ambiguities,
    aboutOwnStore,
  };
}
