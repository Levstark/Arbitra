import { CONFIDENCE_ORDER, clamp, clamp01, computeConfidence, insufficient, pctText, round2, type Confidence, type ConfidenceLevel } from "./core";

/**
 * Customer Review Intelligence (section 11).
 *
 * Works ONLY on review text the user supplies (pasted or imported reviews of their
 * own products, their own eBay feedback, or text they have the right to use).
 * Nothing is fetched or scraped. Every theme is backed by the actual review text:
 * counts are distinct reviews, examples are short verbatim substrings of a review,
 * and a theme with no matching text simply does not appear. Pure — no I/O.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ReviewInput {
  id: string;
  text: string;
  /** 1–5, or null when the review has no rating. */
  rating: number | null;
  /** As supplied (not parsed or reformatted); null when unknown. */
  date: string | null;
  /** Provenance label, e.g. "Pasted by you — Amazon reviews of your product". */
  source: string;
}

export type ReviewInputFormat = "csv" | "blocks" | "lines" | "empty";

export interface ParsedReviews {
  reviews: ReviewInput[];
  /** Rows/lines that could not be used (no text, no letters or digits, or over the review limit). */
  skipped: number;
  /** Reviews cut to MAX_REVIEW_CHARS. */
  truncated: number;
  format: ReviewInputFormat;
  notes: string[];
}

export type ThemeKey =
  | "size_fit"
  | "quality"
  | "material"
  | "compatibility"
  | "packaging"
  | "durability"
  | "ease_of_use"
  | "value"
  | "delivery"
  | "instructions"
  | "noise"
  | "battery"
  | "appearance"
  | "smell"
  | "comfort"
  | "safety"
  | "missing_parts"
  | "features"
  | "general";

export type ReviewSectionKey = "customersLove" | "customersComplainAbout" | "buyerObjections" | "returnRiskSignals" | "unmetInformationNeeds" | "listingOpportunities";

export type ThemePolarity = "positive" | "negative" | "mixed" | "neutral";

export interface ReviewExample {
  reviewId: string;
  source: string;
  /** Verbatim substring of the review text, at most MAX_SNIPPET_CHARS characters. */
  snippet: string;
  /** True when the snippet starts / ends part-way through the sentence (render "…"). */
  clippedStart: boolean;
  clippedEnd: boolean;
  rating: number | null;
}

export interface ReviewRef {
  id: string;
  source: string;
}

export interface ThemeItem {
  theme: ThemeKey;
  label: string;
  section: ReviewSectionKey;
  /** Distinct reviews supporting this item. */
  mentions: number;
  /** mentions ÷ total reviews (0–1). */
  share: number;
  polarity: ThemePolarity;
  /** Reviews by polarity: for love/complaint items this is the theme's overall split. */
  polarityBreakdown: { positive: number; negative: number; neutral: number };
  /** Words/phrases that matched, with the number of distinct reviews using each (top 6). */
  matchedTerms: Array<{ term: string; count: number }>;
  /** Up to 3 short verbatim snippets. */
  examples: ReviewExample[];
  confidence: Confidence;
  provenance: Array<{ source: string; count: number }>;
  reviewRefs: ReviewRef[];
  caveat: string | null;
}

export interface ListingOpportunity extends ThemeItem {
  kind: "address" | "highlight";
  /** What to change in the listing. */
  action: string;
  /** Why, in terms of the review evidence. */
  rationale: string;
  basedOn: ReviewSectionKey[];
}

export interface ReviewAnalysis {
  totalReviews: number;
  ratedReviews: number;
  averageRating: number | null;
  /** Reviews per rounded star rating; null when no review has a rating. */
  ratingDistribution: Record<1 | 2 | 3 | 4 | 5, number> | null;
  /** Review-level polarity counts. */
  polarity: { positive: number; negative: number; mixed: number; neutral: number };
  sources: Array<{ source: string; count: number }>;
  customersLove: ThemeItem[];
  customersComplainAbout: ThemeItem[];
  buyerObjections: ThemeItem[];
  returnRiskSignals: ThemeItem[];
  unmetInformationNeeds: ThemeItem[];
  listingOpportunities: ListingOpportunity[];
  confidence: Confidence;
  notes: string[];
}

// ---------------------------------------------------------------------------
// Constants and labels
// ---------------------------------------------------------------------------

export const MAX_REVIEW_CHARS = 4_000;
export const MAX_REVIEWS = 2_000;
export const MAX_SNIPPET_CHARS = 160;
export const MAX_EXAMPLES = 3;

export const THEME_LABELS: Record<ThemeKey, string> = {
  size_fit: "Size & fit expectations",
  quality: "Build quality",
  material: "Material",
  compatibility: "Compatibility",
  packaging: "Packaging",
  durability: "Durability",
  ease_of_use: "Ease of use & setup",
  value: "Value for money",
  delivery: "Delivery",
  instructions: "Instructions & clarity",
  noise: "Noise",
  battery: "Battery & charging",
  appearance: "Appearance & colour accuracy",
  smell: "Smell",
  comfort: "Comfort",
  safety: "Safety concerns",
  missing_parts: "Box contents & missing parts",
  features: "Features buyers mention",
  general: "General",
};

const GENERAL_LABELS: Partial<Record<ReviewSectionKey, string>> = {
  buyerObjections: "General hesitation or questions",
  returnRiskSignals: "Returns or refunds (no specific reason given)",
  unmetInformationNeeds: "Expectations not met (no specific detail given)",
};

export const REVIEW_SECTION_LABELS: Record<ReviewSectionKey, string> = {
  customersLove: "What customers love",
  customersComplainAbout: "What customers complain about",
  buyerObjections: "Buyer objections & questions",
  returnRiskSignals: "Return-risk signals",
  unmetInformationNeeds: "Unmet information needs",
  listingOpportunities: "Listing opportunities",
};

const THEME_CAVEATS: Partial<Record<ThemeKey, string>> = {
  delivery: "Delivery complaints may be about the courier or dispatch rather than the product itself.",
  safety: "Safety mentions need investigating before you list more stock — check the product and its UK compliance.",
  durability: "Durability complaints can point to a product problem that listing changes will not fix — check with your supplier.",
};

// ---------------------------------------------------------------------------
// Regex helpers (custom word boundaries so apostrophes and Unicode letters work)
// ---------------------------------------------------------------------------

const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}])";

/** Word-boundary regex from alternatives (lowercase, normalised apostrophes). */
function wb(...alts: string[]): RegExp {
  return new RegExp(`${B}(?:${alts.join("|")})${E}`, "gu");
}

const NEG_AUX = "(?:doesn't|didn't|does not|did not|won't|will not|wouldn't|would not|dont|don't|didnt|doesnt|wont|wouldnt|can't|cannot|cant)";
const NUM_WORD = "(?:a|an|one|two|three|four|five|six|a few|a couple of|\\d+)";
const COMPARATIVE = "(?:smaller|bigger|larger|tinier|shorter|longer|thinner|thicker|narrower|wider|taller|lighter|heavier)";
const EXPECTED = "(?:i |we )?(?:had )?(?:expected|anticipated|thought|imagined|pictured|it looks?|it looked|advertised|described|shown)";

const THEME_PATTERNS: Array<{ key: Exclude<ThemeKey, "general">; re: RegExp }> = [
  {
    key: "size_fit",
    re: wb(
      `${COMPARATIVE} than ${EXPECTED}`,
      "too (?:small|big|large|tight|loose|short|long|narrow|wide|tall|thin|thick|bulky|tiny)",
      "true to size",
      "runs? (?:small|large|big)",
      `${NEG_AUX} fit`,
      "fits? (?:perfectly|well|great|nicely|snugly|fine|lovely|like a glove)",
      "(?:the )?fit (?:is|was)",
      "sizes?",
      "sizing",
      "dimensions?",
      "measurements?",
      "measured",
      '\\d+(?:\\.\\d+)? ?(?:cm|mm|inch|inches|ft|feet|metres?|meters?)',
      "tiny",
      "huge",
      "bulky",
      "compact",
    ),
  },
  {
    key: "quality",
    re: wb(
      "quality",
      "well[- ]made",
      "well[- ]built",
      "solidly built",
      "badly made",
      "poorly made",
      "cheaply made",
      "feels? (?:cheap|flimsy|solid|sturdy|premium|robust|nice|expensive|well made)",
      "flimsy",
      "sturdy",
      "solid",
      "premium",
      "robust",
      "build quality",
      "construction",
      "craftsmanship",
      "cheap plastic",
    ),
  },
  {
    key: "material",
    re: wb(
      "materials?",
      "fabric",
      "plastic",
      "metal",
      "stainless steel",
      "steel",
      "aluminium",
      "aluminum",
      "wood(?:en)?",
      "bamboo",
      "cotton",
      "polyester",
      "nylon",
      "faux leather",
      "leather",
      "silicone",
      "rubber",
      "glass",
      "ceramic",
      "made (?:of|from|out of)",
    ),
  },
  {
    key: "compatibility",
    re: wb(
      "(?:in)?compatib(?:le|ility)",
      `${NEG_AUX} work with`,
      "works? with",
      "worked with",
      "working with",
      "fits? (?:on |onto |in |into )?(?:my|our|the) (?:[\\p{L}\\p{N}]+ ){0,2}?(?:phone|iphone|ipad|samsung|galaxy|pixel|car|van|bike|laptop|macbook|tv|printer|console|ps4|ps5|xbox|switch|camera|model|version|machine|vehicle|charger|socket|device)",
      "pair(?:s|ed|ing)?",
      "connect(?:s|ed|ing|ion)?",
      "bluetooth",
      "(?:my|our|older|newer|the right|the wrong) (?:model|version)",
    ),
  },
  {
    key: "packaging",
    re: wb(
      "packag(?:ing|ed)",
      "(?:well|badly|poorly|securely|nicely|beautifully|carefully) (?:packed|packaged|wrapped|boxed)",
      "bubble wrap",
      "box (?:was|were|is|came|arrived) (?:damaged|crushed|open|opened|battered|torn|ripped|broken|dented|squashed)",
      "(?:damaged|crushed|battered|torn|opened|broken|squashed) box",
      "gift box",
      "excessive plastic",
      "presentation",
    ),
  },
  {
    key: "durability",
    re: wb(
      "(?<!(?:arrived|came|delivered) )broke(?:n)?",
      "breaks?",
      "breaking",
      "snapped",
      "cracked",
      "cracks?",
      "fell apart",
      "falling apart",
      "stopped working",
      "stop working",
      "quit working",
      "died",
      "gave up",
      "worn out",
      "wore out",
      "wearing out",
      "fray(?:ed|ing|s)?",
      "peel(?:ed|ing|s)?",
      "ripped",
      "durable",
      "durability",
      "lasted",
      "(?:still )?lasts? (?:long|well|ages)",
      "still (?:going|working|works|holding up|in one piece|going strong)",
      "held up",
      "holding up",
      `after ${NUM_WORD} (?:days?|weeks?|months?|uses?|washes?)`,
      `within ${NUM_WORD} (?:days?|weeks?|months?|uses?)`,
    ),
  },
  {
    key: "ease_of_use",
    re: wb(
      "easy to (?:use|set up|setup|install|assemble|fit|clean|operate|follow|put together|fold|store|adjust)",
      "simple to (?:use|set up|install|assemble)",
      "(?:hard|difficult|tricky|impossible|awkward|fiddly) to (?:use|set up|setup|install|assemble|fit|clean|operate|put together|adjust|open|close|fold)",
      "user[- ]friendly",
      "intuitive",
      "set[- ]?up",
      "install(?:ed|ing|ation)?",
      "assembl(?:e|ed|y|ing)",
      "fiddly",
      "complicated",
      "straightforward",
      "plug and play",
      "effortless",
      "easy",
    ),
  },
  {
    key: "value",
    re: wb(
      "value for money",
      "value",
      "worth (?:the money|it|every penny|the price|buying)",
      "overpriced",
      "expensive",
      "pricey",
      "bargain",
      "for the price",
      "rip[- ]off",
      "waste of money",
      "money",
      "price(?:d)?",
      "cheap(?:er)?",
      "affordable",
      "costs?",
      "costly",
    ),
  },
  {
    key: "delivery",
    re: wb(
      "deliver(?:y|ed|ies)",
      "arriv(?:ed|al|es)",
      "courier",
      "postage",
      "postman",
      "in the post",
      "by post",
      "lost in (?:the )?post",
      "shipping",
      "shipped",
      "dispatch(?:ed)?",
      "parcel",
      "tracking",
      "never arrived",
      "next day",
      "on time",
      "royal mail",
      "evri",
      "hermes",
      "dpd",
      "yodel",
      "dhl",
    ),
  },
  {
    key: "instructions",
    re: wb(
      "instructions?",
      "manual",
      "user guide",
      "guide",
      "leaflet",
      "booklet",
      "diagrams?",
      "directions",
      "not in english",
      "explanation",
    ),
  },
  {
    key: "noise",
    re: wb(
      "nois(?:e|y|ier|iest)",
      "loud(?:er|ly)?",
      "quiet(?:er|ly)?",
      "silent(?:ly)?",
      "rattl(?:e|es|ed|ing)",
      "buzz(?:es|ed|ing)?",
      "hum(?:s|ming)?",
      "squeak(?:s|y|ed|ing)?",
      "whin(?:e|es|ing)",
      "decibels?",
      "\\d+ ?db",
    ),
  },
  {
    key: "battery",
    re: wb(
      "battery life",
      "batter(?:y|ies)",
      "charg(?:es|ed|ing|er|ers)",
      "(?:full|single|one|a) charge",
      "charge (?:it|them|up|fully|quickly|slowly)",
      `${NEG_AUX} charge`,
      "hold(?:s|ing)? (?:a |its |the )?charge",
      "recharg(?:e|eable|ed|ing)",
      "usb[- ]?c",
      "usb",
      "mah",
      "power bank",
      "run ?time",
      "hours? (?:of use|of battery|on a charge|per charge)",
      "drains?",
      "draining",
    ),
  },
  {
    key: "appearance",
    re: wb(
      "colou?rs?",
      "colou?red",
      "shades?",
      "looks? (?:great|good|nice|lovely|amazing|beautiful|stunning|cheap|different|nothing like|exactly like|like the (?:picture|photo|image)s?)",
      "look(?:s|ed)? (?:better|worse) (?:than|in)",
      "appearance",
      "(?:as|like the|in the|than the|from the) (?:pictures?|photos?|images?)",
      "pictured",
      "beautiful",
      "gorgeous",
      "stunning",
      "stylish",
      "ugly",
      "design",
      "finish",
      "(?:darker|lighter|brighter|duller|paler) (?:colou?r|shade)",
    ),
  },
  {
    key: "smell",
    re: wb("chemical smell", "smell(?:s|y|ed|ing)?", "odou?rs?", "stinks?", "stank", "stench", "reeks?", "fumes?", "scent(?:ed)?"),
  },
  {
    key: "comfort",
    re: wb(
      "comfort(?:able|ably)?",
      "uncomfortable",
      "comfy",
      "soft(?:er|ness)?",
      "itch(?:y|es)?",
      "scratchy",
      "digs? in(?:to)?",
      "cushion(?:ed|ing)?",
      "padd(?:ed|ing)",
      "ergonomic",
      "breathable",
      "sweaty",
      "pinch(?:es|ing)?",
    ),
  },
  {
    key: "safety",
    re: wb(
      "safe(?:ty)?(?! and sound)",
      "unsafe",
      "dangerous",
      "danger",
      "hazard(?:ous)?",
      "caught fire",
      "fire(?! ?(?:tv|stick|tablet))",
      "burn(?:t|ed|s|ing)?",
      "overheat(?:s|ed|ing)?",
      "hot to (?:the )?touch",
      "sparks?",
      "sparked",
      "electric shock",
      "shocked",
      "melt(?:ed|ing|s)?",
      "sharp edges?",
      "choking",
      "smoke",
      "smoking",
      "explod(?:e|ed|ing)",
      "toxic",
      "injur(?:y|ed|ies)",
    ),
  },
  {
    key: "missing_parts",
    re: wb(
      "missing",
      "not included",
      "(?:wasn't|was not|weren't|were not|isn't|is not|aren't|are not) included",
      "(?:didn't|did not|doesn't|does not|didnt|doesnt) come with",
      "came without",
      "incomplete",
      "no (?:screws|batteries|charger|cable|plug|fixings|bolts|instructions|remote|adapter|adaptor|manual)",
      "came with",
      "comes with",
      "what's in the box",
      "in the box",
      "only (?:one|two|three|\\d+) (?:in the box|included|in the pack|instead of)",
    ),
  },
  {
    key: "features",
    re: wb(
      "features?",
      "functions?",
      "functionality",
      "modes?",
      "settings?",
      "timer",
      "remote(?: control)?",
      "app",
      "waterproof",
      "water[- ]resistant",
      "adjustable",
      "foldable",
      "folding",
      "portable",
      "lightweight",
      "wireless",
      "cordless",
      "magnetic",
      "detachable",
      "removable",
      "washable",
      "dishwasher safe",
      "non[- ]slip",
      "storage",
      "pockets?",
      "wish it had",
      "would be (?:nice|better|great|good) if",
      "(?:does|did|will|would|can) it (?:have|come|work|fit|hold)",
      "lacks?",
      "lacking",
    ),
  },
];

export const THEME_ORDER: ThemeKey[] = [...THEME_PATTERNS.map((t) => t.key), "general"];

// --- Buyer cues -------------------------------------------------------------

const OBJECTION_CUES = wb(
  "(?:wasn't|was not|wasnt|weren't|were not|not) (?:sure|certain|convinced)",
  "unsure",
  "worried",
  "worry",
  "concerned",
  "concerns?",
  "hesitant",
  "hesitat(?:ed|ion)",
  "nervous",
  "sceptical",
  "skeptical",
  "doubt(?:s|ed|ful)?",
  "had my doubts",
  "wondering",
  "wondered",
  "(?:almost|nearly) didn't (?:buy|order)",
  "thought twice",
  "on the fence",
  "took a (?:chance|gamble|punt)",
  "risky",
  "afraid",
);

/** Return cues that a preceding negation cancels ("didn't send it back"). */
const RETURN_CUES_NEGATABLE = wb(
  "returned",
  "had to return",
  "return(?:ing)? (?:it|them|this|these|the item|the product|for a refund)",
  "sen(?:t|d|ding) (?:it |them |this |these |the item |the product )?back",
  "refund(?:ed)?",
  "money back",
  "exchang(?:e|ed|ing)",
  "replacement",
);

/** Return cues that already carry their own meaning ("doesn't fit"). */
const RETURN_CUES_FIXED = wb(
  "not as described",
  `${NEG_AUX} fit`,
  "wrong (?:size|item|colou?r|model|product|one|part)",
  "faulty",
  "defective",
  "dead on arrival",
  "doa",
  "not fit for purpose",
);

const UNMET_CUES = wb(
  "(?:didn't|did not|didnt|hadn't|had not) reali[sz](?:e|ed)",
  "wish (?:it|the listing|the description|they|the seller|the photos|the pictures) (?:had )?(?:said|stated|mentioned|showed|made (?:it )?clear|was clearer)",
  "wish i(?:'d| had) known",
  "(?:not|wasn't|isn't|never|was not|is not) (?:mentioned|stated|specified|shown|clear)",
  "no mention",
  "(?:doesn't|didn't|does not|did not|doesnt|didnt) (?:say|mention|state|specify|show)",
  "should (?:say|mention|state|specify|show|be clearer|make (?:it )?clear)",
  `${COMPARATIVE} than (?:i |we )?(?:had )?(?:expected|thought|imagined|pictured|anticipated)`,
  "(?:darker|lighter|different) than (?:i |we )?(?:expected|thought|the (?:picture|photo|image)s?)",
  "expected (?:it )?to",
  "(?:i |we )?thought (?:it|they|this) (?:would|was|were)",
  "misleading",
  "not as (?:described|pictured|shown|advertised)",
  "nothing like the (?:pictures?|photos?|images?|description)",
  "had no idea",
  "be aware",
  "beware",
  "note that",
  "check (?:the )?(?:size|sizes|sizing|dimensions|measurements|compatibility|model)",
  "measure (?:before|first|carefully)",
  "assumed",
);

// --- Polarity lexicon -------------------------------------------------------

/** word → [weight when plain, weight when negated]. */
const LEXICON = new Map<string, [number, number]>();
const lex = (w: number, words: string[], negated?: number) => words.forEach((x) => LEXICON.set(x, [w, negated ?? -w]));

lex(1, ["good", "great", "lovely", "nice", "happy", "pleased", "recommend", "recommended", "sturdy", "easy", "comfortable", "comfy", "best", "impressed", "reliable", "beautiful", "gorgeous", "stunning", "bargain", "ideal", "handy", "durable", "robust", "useful", "satisfied", "fab", "favourite", "favorite", "stylish", "convenient", "effective", "efficient", "gem", "perfectly"]);
lex(1.5, ["excellent", "love", "loved", "loves", "perfect", "amazing", "brilliant", "fantastic", "awesome", "superb", "outstanding", "delighted", "flawless", "fabulous", "wonderful"]);
lex(0.5, ["solid", "easily", "quick", "quickly", "fast", "quiet", "smooth", "accurate", "helpful", "pleasant", "decent", "fine", "strong", "soft", "secure", "snug"]);
lex(0.25, ["ok", "okay"]);
// "works"/"fits"/"worth" are mild alone but strongly negative when negated ("didn't work").
lex(0.5, ["work", "works", "worked", "working", "fit", "fits", "fitted", "worth"], -1.5);
LEXICON.set("recommend", [1, -1.5]);

lex(-1, ["bad", "poor", "poorly", "flimsy", "breaks", "snapped", "cracked", "damaged", "dented", "scratched", "missing", "wrong", "leak", "leaks", "leaked", "leaking", "noisy", "uncomfortable", "itchy", "scratchy", "fiddly", "confusing", "unclear", "overpriced", "unreliable", "fragile", "annoying", "returned", "problem", "problems", "issue", "issues", "fault", "faults", "regret", "cheaply", "flawed", "wobbly", "unstable", "hazard", "stinks", "smelly", "stench", "reeks", "tacky", "ugly", "frayed", "ripped", "torn", "peeling", "rusty", "rusted", "dead", "died", "mediocre", "meh", "complaint", "complaints", "worried"]);
lex(-1.5, ["terrible", "awful", "horrible", "dreadful", "appalling", "rubbish", "junk", "crap", "useless", "worst", "hate", "hated", "disappointed", "disappointing", "disappointment", "broke", "broken", "faulty", "defective", "misleading", "avoid", "waste", "dangerous", "unsafe", "overheats", "overheated", "melted"]);
lex(-0.5, ["loud", "difficult", "expensive", "refund", "unfortunately", "sadly", "stiff", "late"]);

const NEGATORS = new Set(["not", "no", "never", "nothing", "none", "nor", "neither", "cannot", "without", "hardly", "barely", "scarcely", "dont", "didnt", "doesnt", "isnt", "wasnt", "werent", "arent", "cant", "couldnt", "wouldnt", "wont", "shouldnt", "havent", "hasnt", "hadnt", "aint"]);
const isNegator = (t: string) => NEGATORS.has(t) || t.endsWith("n't");

interface Phrase {
  re: RegExp;
  w: number;
  /** Already contains its own negation — never flipped. */
  fixed?: boolean;
}

const PHRASES: Phrase[] = [
  // fixed (self-negating) phrases first
  { re: wb("could(?:n't| not) be happier"), w: 2, fixed: true },
  { re: wb("(?:can't|cannot|cant) fault"), w: 1.5, fixed: true },
  { re: wb("(?:can't|cannot|cant) complain"), w: 1, fixed: true },
  { re: wb("no complaints?", "nothing to complain about"), w: 1.5, fixed: true },
  { re: wb("no (?:problems?|issues?)", "without (?:any )?(?:problems?|issues?)", "never had (?:a |any )?(?:problems?|issues?)"), w: 1, fixed: true },
  { re: wb("not as (?:described|pictured|shown|advertised)", "nothing like the (?:pictures?|photos?|images?|description)"), w: -1.5, fixed: true },
  { re: wb("nothing but (?:problems|trouble|issues)"), w: -1.5, fixed: true },
  { re: wb("(?:do not|don't|dont) (?:buy|bother|waste)"), w: -2, fixed: true },
  { re: wb("never arrived"), w: -1.5, fixed: true },
  { re: wb("no (?:instructions|manual|screws|batteries|charger|cable|plug|fixings|bolts|remote|adapter|adaptor)"), w: -1, fixed: true },
  // ordinary phrases (a preceding negation flips them)
  { re: wb("stop(?:ped)? working", "quit working", "fell apart", "falling apart"), w: -1.5 },
  { re: wb("waste of (?:money|time)", "rip[- ]off"), w: -2 },
  { re: wb("(?:poor|low|bad) quality", "(?:cheaply|badly|poorly) made", "feels? cheap", "cheap plastic"), w: -1.5 },
  { re: wb("too (?:small|big|large|tight|loose|short|long|narrow|wide|tall|thin|thick|heavy|loud|bright|dim|hot|cold|hard|stiff|expensive|flimsy|fiddly|weak|slow|bulky|tiny)"), w: -1 },
  { re: wb(`${COMPARATIVE} than ${EXPECTED}`), w: -1 },
  { re: wb("sen(?:t|d|ding) (?:it |them )?back", "money back"), w: -1 },
  { re: wb("arrived (?:late|damaged|broken|smashed|crushed)", "lost in (?:the )?post"), w: -1.5 },
  { re: wb("(?:hard|difficult|tricky|awkward|impossible) to"), w: -1 },
  { re: wb("chemical smell", "strong smell"), w: -1 },
  { re: wb("exactly as described", "spot on", "does (?:the job|what it says)"), w: 1 },
  { re: wb("as described"), w: 0.5 },
  { re: wb("(?:well|solidly) (?:made|built)", "(?:high|top|great|good) quality"), w: 1 },
  { re: wb("worth every penny", "highly recommend(?:ed)?", "works (?:perfectly|great|brilliantly|a treat)", "fits perfectly", "still going strong"), w: 1.5 },
  { re: wb("would recommend", "works well", "so far so good", "still work(?:s|ing)", "(?:held|holding) up well", "five stars", "5 stars"), w: 1 },
  { re: wb("easy to (?:use|install|set up|setup|assemble|fit|clean|follow)"), w: 1 },
  { re: wb("true to size", "value for money"), w: 0.5 },
];

// ---------------------------------------------------------------------------
// Text utilities
// ---------------------------------------------------------------------------

interface Span {
  start: number;
  end: number;
}

/** Lowercase without changing string length, with typographic apostrophes normalised. */
function normalise(text: string): string {
  let out = "";
  for (const ch of text.split("")) {
    if (ch === "’" || ch === "‘" || ch === "`") {
      out += "'";
      continue;
    }
    const lower = ch.toLowerCase();
    out += lower.length === 1 ? lower : ch;
  }
  return out;
}

const HAS_WORD = /[\p{L}\p{N}]/u;
const isSpace = (ch: string | undefined) => ch !== undefined && /\s/.test(ch);

function trimSpan(text: string, start: number, end: number): Span | null {
  let s = start;
  let e = end;
  while (s < e && isSpace(text[s])) s++;
  while (e > s && isSpace(text[e - 1])) e--;
  return e > s ? { start: s, end: e } : null;
}

const TERMINATORS = new Set([".", "!", "?", "…"]);
const CLOSERS = new Set(['"', "'", ")", "]", "”", "’", "»"]);

/** Sentence spans (offsets into `text`), split at line breaks and sentence punctuation. */
export function sentenceSpans(text: string): Span[] {
  const out: Span[] = [];
  let start = 0;
  const push = (s: number, e: number) => {
    const t = trimSpan(text, s, e);
    if (t && HAS_WORD.test(text.slice(t.start, t.end))) out.push(t);
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") {
      push(start, i);
      start = i + 1;
      continue;
    }
    if (TERMINATORS.has(ch)) {
      let j = i + 1;
      while (j < text.length && (TERMINATORS.has(text[j]) || CLOSERS.has(text[j]))) j++;
      if (j >= text.length || isSpace(text[j])) {
        push(start, j);
        start = j;
        i = j - 1;
      }
    }
  }
  push(start, text.length);
  return out;
}

const CLAUSE_BREAK = /;|\s[-–—]\s|(?<!(?:nothing|anything|all|not only)),?\s+(?=(?:but|however|although|though|except|whereas|unfortunately|sadly)(?![\p{L}\p{N}]))/gu;

function clauseSpans(norm: string, sentence: Span): Span[] {
  const s = norm.slice(sentence.start, sentence.end);
  const out: Span[] = [];
  let cursor = 0;
  for (const m of s.matchAll(CLAUSE_BREAK)) {
    const idx = m.index ?? 0;
    const t = trimSpan(norm, sentence.start + cursor, sentence.start + idx);
    if (t) out.push(t);
    cursor = idx + m[0].length;
  }
  const last = trimSpan(norm, sentence.start + cursor, sentence.end);
  if (last) out.push(last);
  return out.length ? out : [sentence];
}

interface Token {
  t: string;
  start: number;
  end: number;
}

const TOKEN = /[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu;

function tokens(norm: string, span: Span): Token[] {
  const s = norm.slice(span.start, span.end);
  return [...s.matchAll(TOKEN)].map((m) => ({ t: m[0], start: span.start + (m.index ?? 0), end: span.start + (m.index ?? 0) + m[0].length }));
}

/** Sentiment score of one clause: phrases first, then words, with negation flipping. */
function clauseScore(norm: string, clause: Span): number {
  const toks = tokens(norm, clause);
  const consumed: Span[] = [];
  const isConsumed = (a: number, b: number) => consumed.some((c) => a < c.end && b > c.start);
  const negatedBefore = (pos: number) => {
    const before = toks.filter((k) => k.end <= pos && !isConsumed(k.start, k.end)).slice(-3);
    return before.some((k) => isNegator(k.t));
  };
  const text = norm.slice(clause.start, clause.end);
  let score = 0;
  for (const p of PHRASES) {
    for (const m of text.matchAll(p.re)) {
      const a = clause.start + (m.index ?? 0);
      const b = a + m[0].length;
      if (isConsumed(a, b)) continue;
      const flip = !p.fixed && negatedBefore(a);
      score += flip ? -p.w : p.w;
      consumed.push({ start: a, end: b });
    }
  }
  toks.forEach((k, i) => {
    if (isConsumed(k.start, k.end)) return;
    const entry = LEXICON.get(k.t);
    if (!entry) return;
    const window = toks.slice(Math.max(0, i - 3), i).filter((x) => !isConsumed(x.start, x.end));
    score += window.some((x) => isNegator(x.t)) ? entry[1] : entry[0];
  });
  return score;
}

type Pol = "positive" | "negative" | "neutral";

function polarityOf(score: number, rating: number | null): Pol {
  if (score > 0) return "positive";
  if (score < 0) return "negative";
  if (rating !== null) {
    if (rating >= 4) return "positive";
    if (rating <= 2) return "negative";
  }
  return "neutral";
}

function cleanTerm(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** A ≤160-char verbatim window of the sentence, centred near `focus`, snapped to word boundaries. */
function makeSnippet(text: string, sentence: Span, focus: Span): { start: number; end: number; clippedStart: boolean; clippedEnd: boolean } {
  if (sentence.end - sentence.start <= MAX_SNIPPET_CHARS) return { start: sentence.start, end: sentence.end, clippedStart: false, clippedEnd: false };
  let start = clamp(focus.start - 50, sentence.start, sentence.end - MAX_SNIPPET_CHARS);
  let end = Math.min(sentence.end, start + MAX_SNIPPET_CHARS);
  if (start > sentence.start && !isSpace(text[start - 1])) {
    const sp = text.indexOf(" ", start);
    if (sp !== -1 && sp < focus.start) start = sp + 1;
  }
  if (end < sentence.end && !isSpace(text[end])) {
    const sp = text.lastIndexOf(" ", end);
    if (sp > Math.max(start, focus.end)) end = sp;
  }
  const t = trimSpan(text, start, end) ?? { start, end };
  const finalEnd = Math.min(t.end, t.start + MAX_SNIPPET_CHARS);
  return { start: t.start, end: finalEnd, clippedStart: t.start > sentence.start, clippedEnd: finalEnd < sentence.end };
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function normaliseHeader(h: string): string {
  return h
    .replace(/^﻿/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[_\-.:/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TEXT_HEADER = /^(?:(?:customer |buyer )?(?:review|feedback|comment)s?(?: (?:text|body|content|comment|message|details))?|text|body|content|message|comment text|feedback comment)$/;
const RATING_HEADER = /^(?:(?:review |star |customer |overall )?rating|stars?|star rating|score|rating out of 5|overall)$/;
const DATE_HEADER = /^(?:(?:review |feedback |posted |created |submission )?date|date (?:posted|created|reviewed|added|left)|created(?: at)?|posted(?: on| at)?|reviewed on|time|timestamp)$/;
const TITLE_HEADER = /^(?:(?:review )?title|headline|summary|subject)$/;
const ID_HEADER = /^(?:review )?id$/;

/** RFC 4180-style CSV parsing: quoted fields may contain delimiters, quotes ("") and newlines. */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** A 1–5 rating from text such as "4", "4.0 out of 5 stars", "★★★★☆" or "Rating: 4". Null otherwise. */
export function parseRating(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  const filled = (s.match(/★/g) ?? []).length;
  if (filled >= 1 && filled <= 5) return filled;
  if (/(?:\/|out of)\s*10\b/i.test(s)) return null; // other scales are not converted (no guessing)
  const m = s.match(/(\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

const LEADING_RATING = /^\s*(?:(?:rating|rated|stars?)\s*[:=]?\s*([1-5](?:\.\d)?)(?:\s*(?:\/\s*5|out of 5|stars?))?|([1-5](?:\.\d)?)\s*(?:\/\s*5|out of 5|stars?|★)|([★☆]{5}))/i;

/** Optional rating at the very start of a pasted review ("5/5 …", "4 stars - …", "★★★★☆ …"). The text is kept whole. */
function leadingRating(text: string): number | null {
  const m = text.match(LEADING_RATING);
  if (!m) return null;
  return parseRating(m[1] ?? m[2] ?? m[3] ?? null);
}

function validRating(r: number | null | undefined): number | null {
  return typeof r === "number" && Number.isFinite(r) && r >= 1 && r <= 5 ? r : null;
}

/**
 * Parse pasted review text. Accepts:
 *  - CSV/TSV with a header row containing a text/review/body column (optional rating/stars, date, title, id columns);
 *  - blank-line-separated blocks (one review per block);
 *  - one review per line.
 * Empty lines are ignored; each review is capped at MAX_REVIEW_CHARS and at most MAX_REVIEWS are kept.
 */
export function parseReviews(raw: string, source: string, options: { idPrefix?: string } = {}): ParsedReviews {
  const prefix = options.idPrefix ?? "r";
  const label = source.trim() || "Unlabelled source";
  const text = (raw ?? "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const reviews: ReviewInput[] = [];
  let skipped = 0;
  let truncated = 0;
  let overLimit = 0;
  const notes: string[] = [];

  const add = (body: string, rating: number | null, date: string | null, id?: string | null) => {
    const t = body.trim();
    if (!t || !HAS_WORD.test(t)) {
      skipped++;
      return;
    }
    if (reviews.length >= MAX_REVIEWS) {
      skipped++;
      overLimit++;
      return;
    }
    let finalText = t;
    if (finalText.length > MAX_REVIEW_CHARS) {
      finalText = finalText.slice(0, MAX_REVIEW_CHARS);
      truncated++;
    }
    const n = reviews.length + 1;
    const cleanId = id?.trim();
    reviews.push({ id: cleanId ? `${prefix}${cleanId}` : `${prefix}${n}`, text: finalText, rating: validRating(rating), date: date?.trim() || null, source: label });
  };

  const lines = text.split("\n");
  const firstLine = lines.find((l) => l.trim() !== "") ?? "";
  if (!firstLine) return { reviews, skipped, truncated, format: "empty", notes };

  // --- CSV / TSV with a recognised header -----------------------------------
  let csv: { delimiter: string; textIdx: number; ratingIdx: number; dateIdx: number; titleIdx: number; idIdx: number } | null = null;
  for (const delimiter of [",", "\t", ";"]) {
    if (!firstLine.includes(delimiter)) continue;
    const header = parseCsv(firstLine, delimiter)[0] ?? [];
    const cells = header.map(normaliseHeader);
    if (cells.some((c) => c.length > 40 || /[.!?]/.test(c))) continue;
    const textCandidates = cells.map((c, i) => (TEXT_HEADER.test(c) ? i : -1)).filter((i) => i >= 0);
    if (!textCandidates.length) continue;
    const textIdx = textCandidates.find((i) => /text|body|content/.test(cells[i])) ?? textCandidates[0];
    csv = {
      delimiter,
      textIdx,
      ratingIdx: cells.findIndex((c) => RATING_HEADER.test(c)),
      dateIdx: cells.findIndex((c) => DATE_HEADER.test(c)),
      titleIdx: cells.findIndex((c) => TITLE_HEADER.test(c)),
      idIdx: cells.findIndex((c) => ID_HEADER.test(c)),
    };
    break;
  }

  if (csv) {
    const rows = parseCsv(text.slice(text.indexOf(firstLine)), csv.delimiter).slice(1);
    const seenIds = new Set<string>();
    for (const row of rows) {
      if (row.every((c) => c.trim() === "")) continue; // blank line
      const body = row[csv.textIdx] ?? "";
      const title = csv.titleIdx >= 0 ? (row[csv.titleIdx] ?? "").trim() : "";
      const combined = title && body.trim() ? `${title}\n${body.trim()}` : body;
      let id = csv.idIdx >= 0 ? (row[csv.idIdx] ?? "").trim() || null : null;
      if (id && seenIds.has(id)) id = null;
      if (id) seenIds.add(id);
      add(combined, csv.ratingIdx >= 0 ? parseRating(row[csv.ratingIdx]) : null, csv.dateIdx >= 0 ? (row[csv.dateIdx] ?? null) : null, id);
    }
    finishNotes();
    return { reviews, skipped, truncated, format: "csv", notes };
  }

  // A single-column file whose first line is just a header such as "Review".
  let body = text;
  if (TEXT_HEADER.test(normaliseHeader(firstLine.replace(/^"|"$/g, "")))) {
    body = text.slice(text.indexOf(firstLine) + firstLine.length);
    notes.push(`Treated the first line ("${firstLine.trim()}") as a column header.`);
  }

  const unquote = (s: string) => {
    const t = s.trim();
    return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/""/g, '"') : t;
  };

  const nonEmpty = body.split("\n").filter((l) => l.trim() !== "");
  const blocks = body.split(/\n[ \t]*\n+/).map((b) => b.trim()).filter(Boolean);
  const separators = Math.max(0, blocks.length - 1);
  const useBlocks = blocks.length >= 2 && blocks.length < nonEmpty.length && separators >= 0.2 * nonEmpty.length;

  if (useBlocks) {
    for (const b of blocks) {
      const t = b
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join("\n");
      add(unquote(t), leadingRating(t), null);
    }
  } else {
    for (const l of nonEmpty) {
      const t = unquote(l);
      add(t, leadingRating(t), null);
    }
  }
  finishNotes();
  return { reviews, skipped, truncated, format: useBlocks ? "blocks" : "lines", notes };

  function finishNotes() {
    if (overLimit) notes.push(`Only the first ${MAX_REVIEWS.toLocaleString("en-GB")} reviews were kept; ${overLimit} more were not analysed.`);
    if (truncated) notes.push(`${truncated} review${truncated === 1 ? " was" : "s were"} longer than ${MAX_REVIEW_CHARS.toLocaleString("en-GB")} characters and ${truncated === 1 ? "was" : "were"} shortened.`);
    const emptyRows = skipped - overLimit;
    if (emptyRows > 0) notes.push(`${emptyRows} row${emptyRows === 1 ? "" : "s"} had no usable review text and ${emptyRows === 1 ? "was" : "were"} skipped.`);
  }
}

// ---------------------------------------------------------------------------
// Confidence
// ---------------------------------------------------------------------------

const BANDS: Record<ConfidenceLevel, [number, number]> = {
  INSUFFICIENT_DATA: [0, 0],
  LOW: [30, 49],
  MEDIUM: [50, 69],
  HIGH: [70, 84],
  VERY_HIGH: [85, 100],
};

/** Confidence in one theme, from how many reviews mention it and what share of all reviews that is. */
export function themeConfidence(mentions: number, totalReviews: number): Confidence {
  if (mentions < 1 || totalReviews < 1) return insufficient("No review mentions this");
  const share = clamp01(mentions / totalReviews);
  let level: ConfidenceLevel = "LOW";
  if (mentions >= 5 && share >= 0.1) level = "HIGH";
  else if (mentions >= 2 && share >= 0.05) level = "MEDIUM";
  const reasons = [`Mentioned in ${mentions} of ${totalReviews} review${totalReviews === 1 ? "" : "s"} (${pctText(share)})`];
  if (mentions === 1) reasons.push("A single mention is anecdotal");
  else if (level === "LOW") reasons.push("Only a small share of the reviews mention it");
  if (level === "MEDIUM") reasons.push("Recurring, but needs 5+ mentions and at least 10% of reviews for high confidence");
  reasons.push("Based only on the reviews you supplied");
  const raw = 100 * (0.55 * clamp01(mentions / 5) + 0.45 * clamp01(share / 0.1));
  const [lo, hi] = BANDS[level];
  return { level, score: Math.round(clamp(raw, lo, hi)), reasons };
}

/** Lower a confidence by `steps` levels (never below LOW) and/or cap it, keeping the score inside the new band. */
export function adjustConfidence(c: Confidence, opts: { stepDown?: number; cap?: ConfidenceLevel; reasons?: string[] }): Confidence {
  if (c.level === "INSUFFICIENT_DATA") return { ...c, reasons: [...c.reasons, ...(opts.reasons ?? [])] };
  let idx = CONFIDENCE_ORDER.indexOf(c.level) - (opts.stepDown ?? 0);
  idx = Math.max(CONFIDENCE_ORDER.indexOf("LOW"), idx);
  if (opts.cap) idx = Math.min(idx, CONFIDENCE_ORDER.indexOf(opts.cap));
  const level = CONFIDENCE_ORDER[idx];
  const [lo, hi] = BANDS[level];
  return { level, score: Math.round(clamp(c.score, lo, hi)), reasons: [...c.reasons, ...(opts.reasons ?? [])] };
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

interface Candidate {
  reviewIdx: number;
  start: number;
  end: number;
  clippedStart: boolean;
  clippedEnd: boolean;
}

interface Bucket {
  reviews: Map<number, Candidate>;
  pol: Map<number, Set<Pol>>;
  terms: Map<string, Set<number>>;
}

const newBucket = (): Bucket => ({ reviews: new Map(), pol: new Map(), terms: new Map() });

interface ThemeHit {
  theme: Exclude<ThemeKey, "general">;
  term: string;
  focus: Span;
  pol: Pol;
}

interface SentenceInfo {
  span: Span;
  hits: ThemeHit[];
  pol: Pol;
}

const CUE_SECTIONS = ["buyerObjections", "returnRiskSignals", "unmetInformationNeeds"] as const;
type CueSection = (typeof CUE_SECTIONS)[number];

function emptyAnalysis(notes: string[]): ReviewAnalysis {
  return {
    totalReviews: 0,
    ratedReviews: 0,
    averageRating: null,
    ratingDistribution: null,
    polarity: { positive: 0, negative: 0, mixed: 0, neutral: 0 },
    sources: [],
    customersLove: [],
    customersComplainAbout: [],
    buyerObjections: [],
    returnRiskSignals: [],
    unmetInformationNeeds: [],
    listingOpportunities: [],
    confidence: insufficient("No reviews supplied"),
    notes,
  };
}

/**
 * Analyse the supplied reviews into evidence-backed themes. With no reviews every
 * section is empty and confidence is INSUFFICIENT_DATA.
 */
export function analyseReviews(input: ReviewInput[]): ReviewAnalysis {
  const reviews = dedupeIds((input ?? []).filter((r) => r && typeof r.text === "string" && HAS_WORD.test(r.text)));
  if (!reviews.length) return emptyAnalysis(["Paste or import reviews you have the right to use to see themes. Nothing is fetched or invented."]);
  const total = reviews.length;

  const themeBuckets = new Map<ThemeKey, Bucket>(); // all theme mentions (for breakdowns)
  const love = new Map<ThemeKey, Bucket>();
  const complain = new Map<ThemeKey, Bucket>();
  const cues: Record<CueSection, Map<ThemeKey, Bucket>> = { buyerObjections: new Map(), returnRiskSignals: new Map(), unmetInformationNeeds: new Map() };
  const reviewPolarity = { positive: 0, negative: 0, mixed: 0, neutral: 0 };
  const norms: string[] = [];

  const bucket = (m: Map<ThemeKey, Bucket>, k: ThemeKey) => {
    let b = m.get(k);
    if (!b) m.set(k, (b = newBucket()));
    return b;
  };
  const record = (b: Bucket, reviewIdx: number, cand: Candidate | null, pol: Pol, term: string) => {
    if (cand && !b.reviews.has(reviewIdx)) b.reviews.set(reviewIdx, cand);
    if (!cand && !b.reviews.has(reviewIdx)) return;
    let ps = b.pol.get(reviewIdx);
    if (!ps) b.pol.set(reviewIdx, (ps = new Set()));
    ps.add(pol);
    const key = cleanTerm(term);
    if (key) {
      let s = b.terms.get(key);
      if (!s) b.terms.set(key, (s = new Set()));
      s.add(reviewIdx);
    }
  };

  reviews.forEach((review, ri) => {
    const text = review.text;
    const norm = normalise(text);
    norms.push(norm);
    const rating = validRating(review.rating);
    const sentences: SentenceInfo[] = sentenceSpans(text).map((span) => {
      const hits: ThemeHit[] = [];
      let sentenceScore = 0;
      for (const clause of clauseSpans(norm, span)) {
        const score = clauseScore(norm, clause);
        sentenceScore += score;
        const pol = polarityOf(score, rating);
        const clauseText = norm.slice(clause.start, clause.end);
        for (const t of THEME_PATTERNS) {
          for (const m of clauseText.matchAll(t.re)) {
            const start = clause.start + (m.index ?? 0);
            hits.push({ theme: t.key, term: m[0], focus: { start, end: start + m[0].length }, pol });
          }
        }
      }
      return { span, hits, pol: polarityOf(sentenceScore, rating) };
    });

    // review-level polarity
    const clausePols = new Set(sentences.map((s) => s.pol));
    if (clausePols.has("positive") && clausePols.has("negative")) reviewPolarity.mixed++;
    else if (clausePols.has("positive")) reviewPolarity.positive++;
    else if (clausePols.has("negative")) reviewPolarity.negative++;
    else reviewPolarity.neutral++;

    // theme mentions → love / complain
    for (const s of sentences) {
      for (const h of s.hits) {
        const cand = { reviewIdx: ri, ...makeSnippet(text, s.span, h.focus) };
        record(bucket(themeBuckets, h.theme), ri, cand, h.pol, h.term);
        if (h.pol === "positive") record(bucket(love, h.theme), ri, cand, h.pol, h.term);
        if (h.pol === "negative") record(bucket(complain, h.theme), ri, cand, h.pol, h.term);
      }
    }

    // buyer cues (sentence level), linked to themes in the same or neighbouring sentence
    sentences.forEach((s, si) => {
      const sText = norm.slice(s.span.start, s.span.end);
      const found: Record<CueSection, Array<{ term: string; focus: Span }>> = { buyerObjections: [], returnRiskSignals: [], unmetInformationNeeds: [] };
      for (const m of sText.matchAll(OBJECTION_CUES)) found.buyerObjections.push({ term: m[0], focus: offset(s.span.start, m) });
      const q = text.slice(s.span.start, s.span.end).lastIndexOf("?");
      if (q >= 0) found.buyerObjections.push({ term: "question", focus: { start: s.span.start + q, end: s.span.start + q + 1 } });
      const sToks = tokens(norm, s.span);
      for (const m of sText.matchAll(RETURN_CUES_NEGATABLE)) {
        const focus = offset(s.span.start, m);
        const before = sToks.filter((k) => k.end <= focus.start).slice(-3);
        if (!before.some((k) => isNegator(k.t))) found.returnRiskSignals.push({ term: m[0], focus });
      }
      for (const m of sText.matchAll(RETURN_CUES_FIXED)) found.returnRiskSignals.push({ term: m[0], focus: offset(s.span.start, m) });
      for (const m of sText.matchAll(UNMET_CUES)) found.unmetInformationNeeds.push({ term: m[0], focus: offset(s.span.start, m) });

      for (const section of CUE_SECTIONS) {
        const list = found[section];
        if (!list.length) continue;
        let themes = new Set<ThemeKey>(s.hits.map((h) => h.theme));
        if (!themes.size) themes = new Set<ThemeKey>([...(sentences[si - 1]?.hits ?? []), ...(sentences[si + 1]?.hits ?? [])].map((h) => h.theme));
        // a cue that is itself only a question or a generic word shouldn't be pinned to "features" alone
        if (!themes.size) themes = new Set<ThemeKey>(["general"]);
        const first = list[0];
        const cand = { reviewIdx: ri, ...makeSnippet(text, s.span, first.focus) };
        for (const th of themes) {
          const b = bucket(cues[section], th);
          for (const c of list) record(b, ri, cand, section === "returnRiskSignals" ? "negative" : s.pol, c.term === "question" ? "question (?)" : c.term);
        }
      }
    });
  });

  const sourceOf = (ri: number) => reviews[ri].source;
  const breakdownOf = (b: Bucket | undefined) => {
    const out = { positive: 0, negative: 0, neutral: 0 };
    if (!b) return out;
    for (const ps of b.pol.values()) {
      if (ps.has("positive")) out.positive++;
      if (ps.has("negative")) out.negative++;
      if (!ps.has("positive") && !ps.has("negative")) out.neutral++;
    }
    return out;
  };

  const toItem = (section: ReviewSectionKey, theme: ThemeKey, b: Bucket, fixedPolarity?: ThemePolarity, breakdown?: ThemeItem["polarityBreakdown"]): ThemeItem => {
    const ids = [...b.reviews.keys()].sort((a, c) => a - c);
    const mentions = ids.length;
    const bd = breakdown ?? breakdownOf(b);
    const polarity: ThemePolarity = fixedPolarity ?? (bd.positive && bd.negative ? "mixed" : bd.positive ? "positive" : bd.negative ? "negative" : "neutral");
    return {
      theme,
      label: theme === "general" ? (GENERAL_LABELS[section] ?? THEME_LABELS.general) : THEME_LABELS[theme],
      section,
      mentions,
      share: round4(mentions / total),
      polarity,
      polarityBreakdown: bd,
      matchedTerms: [...b.terms.entries()]
        .map(([term, set]) => ({ term, count: set.size }))
        .sort((x, y) => y.count - x.count || x.term.localeCompare(y.term))
        .slice(0, 6),
      examples: pickExamples(ids.map((i) => b.reviews.get(i)!), reviews),
      confidence: themeConfidence(mentions, total),
      provenance: provenanceOf(ids.map(sourceOf)),
      reviewRefs: ids.map((i) => ({ id: reviews[i].id, source: reviews[i].source })),
      caveat: section === "customersLove" ? null : (THEME_CAVEATS[theme] ?? null),
    };
  };

  const sortItems = <T extends ThemeItem>(items: T[]) => items.sort((a, b) => b.mentions - a.mentions || THEME_ORDER.indexOf(a.theme) - THEME_ORDER.indexOf(b.theme));
  const fromMap = (section: ReviewSectionKey, m: Map<ThemeKey, Bucket>, pol?: ThemePolarity, useThemeBreakdown = false) =>
    sortItems([...m.entries()].filter(([, b]) => b.reviews.size > 0).map(([k, b]) => toItem(section, k, b, pol, useThemeBreakdown ? breakdownOf(themeBuckets.get(k)) : undefined)));

  const customersLove = fromMap("customersLove", love, "positive", true);
  const customersComplainAbout = fromMap("customersComplainAbout", complain, "negative", true);
  const buyerObjections = fromMap("buyerObjections", cues.buyerObjections);
  const returnRiskSignals = fromMap("returnRiskSignals", cues.returnRiskSignals, "negative");
  const unmetInformationNeeds = fromMap("unmetInformationNeeds", cues.unmetInformationNeeds);

  const listingOpportunities = deriveOpportunities({ customersLove, customersComplainAbout, buyerObjections, returnRiskSignals, unmetInformationNeeds }, total, reviews);

  // ratings
  const ratings = reviews.map((r) => validRating(r.rating)).filter((r): r is number => r !== null);
  const ratingDistribution = ratings.length
    ? ratings.reduce<Record<1 | 2 | 3 | 4 | 5, number>>(
        (acc, r) => {
          const k = clamp(Math.round(r), 1, 5) as 1 | 2 | 3 | 4 | 5;
          acc[k]++;
          return acc;
        },
        { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      )
    : null;

  const sources = provenanceOf(reviews.map((r) => r.source));
  const base = computeConfidence({ freshnessHours: null, supportingPoints: total, pointsForFullSupport: 50, providerReliability: 0.85 });
  const confidence: Confidence = { ...base, reasons: [`${total} review${total === 1 ? "" : "s"} supplied by you`, ...base.reasons.filter((r) => !/supporting data point/.test(r)), "Themes are counted from the review text only"] };

  const notes = [
    "Themes come only from the review text you supplied — nothing is fetched, and no theme appears without matching review text.",
    "Reviews are self-selected: people with very good or very bad experiences are more likely to write one.",
  ];
  if (total < 10) notes.push(`With only ${total} review${total === 1 ? "" : "s"}, treat every theme as anecdotal.`);
  if (!ratings.length) notes.push("No star ratings were supplied, so sentiment comes from the wording alone.");
  else if (ratings.length < total) notes.push(`${total - ratings.length} of ${total} reviews have no star rating.`);
  const dupes = total - new Set(norms.map((n) => n.trim())).size;
  if (dupes > 0) notes.push(`${dupes} review${dupes === 1 ? " repeats" : "s repeat"} the exact text of another — if you pasted the same reviews twice, counts will be inflated.`);
  if (customersComplainAbout.some((i) => i.theme === "delivery") || returnRiskSignals.some((i) => i.theme === "delivery")) notes.push(THEME_CAVEATS.delivery!);
  if (![customersLove, customersComplainAbout, buyerObjections, returnRiskSignals, unmetInformationNeeds].some((s) => s.length)) notes.push("No recognised themes were found in these reviews.");

  return {
    totalReviews: total,
    ratedReviews: ratings.length,
    averageRating: ratings.length ? round2(ratings.reduce((a, b) => a + b, 0) / ratings.length) : null,
    ratingDistribution,
    polarity: reviewPolarity,
    sources,
    customersLove,
    customersComplainAbout,
    buyerObjections,
    returnRiskSignals,
    unmetInformationNeeds,
    listingOpportunities,
    confidence,
    notes,
  };
}

function offset(base: number, m: RegExpMatchArray): Span {
  const start = base + (m.index ?? 0);
  return { start, end: start + m[0].length };
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

function dedupeIds(reviews: ReviewInput[]): ReviewInput[] {
  const seen = new Map<string, number>();
  return reviews.map((r) => {
    const id = String(r.id ?? "").trim() || "review";
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return n === 0 && id === r.id ? r : { ...r, id: n === 0 ? id : `${id}#${n + 1}` };
  });
}

function provenanceOf(sources: string[]): Array<{ source: string; count: number }> {
  const counts = new Map<string, number>();
  for (const s of sources) counts.set(s, (counts.get(s) ?? 0) + 1);
  return [...counts.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}

/** Up to 3 examples from distinct reviews, rotating across sources so each source is represented. */
function pickExamples(cands: Candidate[], reviews: ReviewInput[]): ReviewExample[] {
  const bySource = new Map<string, Candidate[]>();
  for (const c of cands) {
    const s = reviews[c.reviewIdx].source;
    const list = bySource.get(s) ?? [];
    list.push(c);
    bySource.set(s, list);
  }
  const queues = [...bySource.values()];
  const out: ReviewExample[] = [];
  const used = new Set<number>();
  while (out.length < MAX_EXAMPLES && queues.some((q) => q.length)) {
    for (const q of queues) {
      const c = q.shift();
      if (!c || used.has(c.reviewIdx)) continue;
      used.add(c.reviewIdx);
      const r = reviews[c.reviewIdx];
      out.push({ reviewId: r.id, source: r.source, snippet: r.text.slice(c.start, c.end), clippedStart: c.clippedStart, clippedEnd: c.clippedEnd, rating: validRating(r.rating) });
      if (out.length >= MAX_EXAMPLES) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Listing opportunities (derived, actionable)
// ---------------------------------------------------------------------------

const ADDRESS_ACTIONS: Partial<Record<ThemeKey, string>> = {
  size_fit: "State exact dimensions with units (and sizing guidance where relevant) prominently in the description and item specifics, and consider a photo with a size reference.",
  compatibility: "List the exact compatible models or versions — and any known exclusions — in the description and item specifics.",
  packaging: "Describe how the item is packed and check your packaging protects it in transit.",
  missing_parts: "Add a clear “What’s in the box” list with quantities and photograph the full contents.",
  durability: "Check the failures with your supplier before listing more stock, and describe materials and intended use accurately rather than overstating toughness.",
  quality: "Describe the build and materials accurately, with close-up photos, so expectations match the product.",
  material: "State the main material(s) accurately in the title or item specifics, with close-up photos.",
  battery: "State the power source, battery type, charging method and whether batteries are included; quote battery life only as specified by the manufacturer.",
  instructions: "Summarise the setup steps in the listing and say whether instructions are included (and in which language).",
  ease_of_use: "Explain setup or assembly in a few short steps and list any tools needed.",
  appearance: "State the colour accurately and use real, unfiltered photos in natural light.",
  noise: "Describe the noise level honestly — quote a decibel figure only if the manufacturer provides one, and avoid claims like “silent” you cannot verify.",
  smell: "If a new-product smell applies to your stock, mention it and how long it takes to air out.",
  comfort: "Describe padding, fit and materials that affect comfort with factual details.",
  safety: "Investigate before relisting: confirm the product meets UK safety requirements, include any safety warnings, and do not make safety claims you cannot verify.",
  delivery: "Review dispatch times, packaging and courier choice, and set accurate dispatch expectations in the listing.",
  value: "Make it clear what the buyer gets (quantity, contents, specification) so the price is easy to judge — without unverifiable claims.",
  features: "Be clear about which features the product does and does not have, so buyers aren’t surprised.",
  general: "Answer the questions buyers raise directly in the description, and make sure photos and wording match the product exactly.",
};

const HIGHLIGHT_THEMES = new Set<ThemeKey>(["quality", "material", "ease_of_use", "value", "comfort", "appearance", "features", "battery", "noise", "durability", "size_fit", "compatibility", "packaging", "instructions"]);
const OPPORTUNITY_SOURCES = ["customersComplainAbout", "unmetInformationNeeds", "buyerObjections", "returnRiskSignals"] as const;
const SECTION_NOUN: Record<(typeof OPPORTUNITY_SOURCES)[number], string> = {
  customersComplainAbout: "complaints",
  unmetInformationNeeds: "unmet expectations",
  buyerObjections: "questions or hesitations",
  returnRiskSignals: "return mentions",
};

function deriveOpportunities(sections: Record<Exclude<ReviewSectionKey, "listingOpportunities">, ThemeItem[]>, total: number, reviews: ReviewInput[]): ListingOpportunity[] {
  const byTheme = new Map<ThemeKey, Array<{ section: (typeof OPPORTUNITY_SOURCES)[number]; item: ThemeItem }>>();
  for (const section of OPPORTUNITY_SOURCES) {
    for (const item of sections[section]) {
      const list = byTheme.get(item.theme) ?? [];
      list.push({ section, item });
      byTheme.set(item.theme, list);
    }
  }
  const sourceById = new Map(reviews.map((r) => [r.id, r.source]));
  const address: ListingOpportunity[] = [];
  for (const [theme, entries] of byTheme) {
    const action = ADDRESS_ACTIONS[theme];
    if (!action) continue;
    const ids = new Set<string>();
    entries.forEach((e) => e.item.reviewRefs.forEach((r) => ids.add(r.id)));
    const mentions = ids.size;
    const examples: ReviewExample[] = [];
    for (const e of [...entries].sort((a, b) => OPPORTUNITY_SOURCES.indexOf(a.section) - OPPORTUNITY_SOURCES.indexOf(b.section))) {
      for (const ex of e.item.examples) if (examples.length < MAX_EXAMPLES && !examples.some((x) => x.reviewId === ex.reviewId)) examples.push(ex);
    }
    const parts = entries.map((e) => `${SECTION_NOUN[e.section]} ${e.item.mentions}`).join(", ");
    const label = theme === "general" ? "Pre-purchase questions & expectations" : THEME_LABELS[theme];
    address.push({
      theme,
      label,
      section: "listingOpportunities",
      mentions,
      share: round4(mentions / total),
      polarity: "negative",
      polarityBreakdown: { positive: 0, negative: mentions, neutral: 0 },
      matchedTerms: mergeTerms(entries.map((e) => e.item.matchedTerms)),
      examples,
      confidence: themeConfidence(mentions, total),
      provenance: provenanceOf([...ids].map((id) => sourceById.get(id) ?? "Unknown source")),
      reviewRefs: [...ids].map((id) => ({ id, source: sourceById.get(id) ?? "Unknown source" })),
      caveat: THEME_CAVEATS[theme] ?? null,
      kind: "address",
      action: `${action} This may reduce related returns and questions.`,
      rationale: `${mentions} of ${total} review${total === 1 ? "" : "s"} (${pctText(mentions / total)}) raise ${theme === "general" ? "questions or expectation gaps" : label.toLowerCase()} (${parts}).`,
      basedOn: entries.map((e) => e.section),
    });
  }
  address.sort((a, b) => Number(b.theme === "safety") - Number(a.theme === "safety") || b.mentions - a.mentions || THEME_ORDER.indexOf(a.theme) - THEME_ORDER.indexOf(b.theme));

  const highlight: ListingOpportunity[] = sections.customersLove
    .filter((i) => HIGHLIGHT_THEMES.has(i.theme) && i.mentions >= 2)
    .slice(0, 3)
    .map((i) => {
      const terms = i.theme === "features" && i.matchedTerms.length ? ` (most mentioned: ${i.matchedTerms.slice(0, 3).map((t) => t.term).join(", ")})` : "";
      return {
        ...i,
        section: "listingOpportunities" as const,
        caveat: null,
        kind: "highlight" as const,
        action: `Customers mention ${i.label.toLowerCase()} positively${terms}. Consider making the relevant facts prominent in your title or first lines — use specific details rather than superlatives, and only claims that are true for your stock.`,
        rationale: `${i.mentions} of ${total} review${total === 1 ? "" : "s"} (${pctText(i.share)}) speak positively about ${i.label.toLowerCase()}.`,
        basedOn: ["customersLove" as const],
      };
    });

  return [...address, ...highlight];
}

function mergeTerms(lists: Array<Array<{ term: string; count: number }>>): Array<{ term: string; count: number }> {
  const m = new Map<string, number>();
  for (const l of lists) for (const t of l) m.set(t.term, Math.max(m.get(t.term) ?? 0, t.count));
  return [...m.entries()].map(([term, count]) => ({ term, count })).sort((a, b) => b.count - a.count || a.term.localeCompare(b.term)).slice(0, 6);
}

/** All sections in display order (handy for UIs and tests). */
export function reviewSections(a: ReviewAnalysis): Array<{ key: ReviewSectionKey; label: string; items: ThemeItem[] }> {
  return (["customersLove", "customersComplainAbout", "buyerObjections", "returnRiskSignals", "unmetInformationNeeds", "listingOpportunities"] as const).map((key) => ({ key, label: REVIEW_SECTION_LABELS[key], items: a[key] }));
}
