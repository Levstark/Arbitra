import { DAY_MS, clamp, clamp01, computeConfidence, round2, weakestLevel, type Confidence, type ConfidenceLevel, type Reason } from "./core";
import { formatDay } from "@/lib/domain/format";

/**
 * Seasonal Market Intelligence — a deterministic UK retail calendar.
 *
 * Pure and offline: every date is computed from calendar rules (fixed dates, the
 * anonymous Gregorian computus for Easter, "nth weekday of month" rules) in UTC and
 * returned as "YYYY-MM-DD". Nothing here is a demand figure: the module only says WHEN
 * seasonal buying happens and how much of the selling window is still reachable once
 * a realistic sourcing + listing lead time is allowed for.
 *
 * Each event instance is keyed by the calendar year of its PEAK, so
 * `ukSeasonalCalendar(2027)` contains Winter 2026/27 (Dec 2026 – Feb 2027, peak in
 * January 2027) and New Year 2027 (selling from 26 Dec 2026), while Boxing Day 2026
 * (selling into January 2027) belongs to 2026.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type SeasonalView = "NOW" | "NEXT_30" | "NEXT_60" | "NEXT_90";
/** closing = the selling window ends within 14 days. */
export type SeasonalPhase = "upcoming" | "research" | "selling" | "closing" | "closed";
export type LateEntryRisk = "LOW" | "MEDIUM" | "HIGH" | "TOO_LATE";

export interface SeasonalWindow {
  eventId: string;
  name: string;
  kind: "event" | "season";
  researchStart: string;
  sellingStart: string;
  peak: string;
  sellingEnd: string;
  phase: SeasonalPhase;
  daysUntilResearch: number;
  daysUntilSellingStart: number;
  daysUntilPeak: number;
  /** Days until sellingEnd, min 0. */
  daysRemaining: number;
  lateEntryRisk: LateEntryRisk;
  /** Calendar certainty: fixed-date events VERY_HIGH, computed dates HIGH, broad seasons MEDIUM. */
  confidence: Confidence;
  reasons: string[];
  buyerNote: string;
  keywords: string[];
}

export type SeasonalCalendarEntry = Omit<SeasonalWindow, "phase" | "daysUntilResearch" | "daysUntilSellingStart" | "daysUntilPeak" | "daysRemaining" | "lateEntryRisk" | "reasons">;

export interface ProductSeasonalMatch extends SeasonalWindow {
  /** 0–100 keyword relevance of the product to this event (not demand). */
  relevance: number;
  matchedTerms: string[];
}

export interface SeasonalProductInput {
  title: string;
  category?: string | null;
  features?: string[];
}

export interface SeasonalRelevance {
  /** 0–100: how favourable the TIMING is right now. null = no seasonal relevance or no data. */
  score: number | null;
  evergreen: boolean;
  best: ProductSeasonalMatch | null;
  matches: ProductSeasonalMatch[];
  windowOpeningSoon: boolean;
  windowClosingSoon: boolean;
  summary: string;
  reasons: Reason[];
  confidence: Confidence;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Realistic sourcing + listing lead time (10–14 days). */
export const LISTING_LEAD_DAYS = 12;
/** A selling window ending within this many days is "closing". */
export const CLOSING_SOON_DAYS = 14;
/** A research window opening within this many days counts as "opening soon". */
export const OPENING_SOON_DAYS = 30;

export const SEASONAL_VIEWS: SeasonalView[] = ["NOW", "NEXT_30", "NEXT_60", "NEXT_90"];
export const SEASONAL_VIEW_LABELS: Record<SeasonalView, string> = {
  NOW: "Now",
  NEXT_30: "Next 30 days",
  NEXT_60: "Next 60 days",
  NEXT_90: "Next 90 days",
};
export const SEASONAL_VIEW_HORIZON_DAYS: Record<SeasonalView, number> = { NOW: 0, NEXT_30: 30, NEXT_60: 60, NEXT_90: 90 };

export type TimingCall = "TOO_EARLY" | "RESEARCH_NOW" | "LIST_NOW" | "LATE_ENTRY" | "TOO_LATE";
export const TIMING_CALL_LABELS: Record<TimingCall, string> = { TOO_EARLY: "TOO EARLY", RESEARCH_NOW: "RESEARCH NOW", LIST_NOW: "LIST NOW", LATE_ENTRY: "LATE ENTRY", TOO_LATE: "TOO LATE" };

/**
 * One plain timing call for a window, plus WHY NOW — calendar timing only, never demand.
 * TOO EARLY → research hasn't opened; RESEARCH NOW → source and list before selling starts;
 * LIST NOW → buyers are shopping and there's time after the lead time; LATE ENTRY → only a
 * small part of the window is left; TOO LATE → less than the lead time remains, or it closed.
 */
export function timingCall(w: Pick<SeasonalWindow, "name" | "phase" | "lateEntryRisk" | "daysUntilResearch" | "daysUntilSellingStart" | "daysRemaining" | "daysUntilPeak">): { call: TimingCall; whyNow: string } {
  const d = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  if (w.phase === "closed" || w.lateEntryRisk === "TOO_LATE")
    return { call: "TOO_LATE", whyNow: w.phase === "closed" ? `The ${w.name} selling window has closed — note it for next year.` : `Only ${d(w.daysRemaining)} left — less than the ~${LISTING_LEAD_DAYS}-day sourcing and listing lead time.` };
  if (w.phase === "upcoming") return { call: "TOO_EARLY", whyNow: `Research opens in ${d(w.daysUntilResearch)}; buyers aren't looking yet.` };
  // a high late-entry risk outranks the phase: starting now, most of the window is gone by the time you're listed
  if (w.lateEntryRisk === "HIGH") return { call: "LATE_ENTRY", whyNow: `${d(w.daysRemaining)} of selling left — after a ~${LISTING_LEAD_DAYS}-day sourcing and listing lead time, only a small part remains.` };
  if (w.phase === "research")
    return { call: "RESEARCH_NOW", whyNow: w.daysUntilSellingStart <= LISTING_LEAD_DAYS ? `Buyers start in ${d(w.daysUntilSellingStart)} — that's inside the ~${LISTING_LEAD_DAYS}-day lead time, so source and list now.` : `Buyers start in ${d(w.daysUntilSellingStart)}; allow ~${LISTING_LEAD_DAYS} days to source and list.` };
  return { call: "LIST_NOW", whyNow: w.daysUntilPeak > 0 ? `Buyers are shopping now; the peak is in ${d(w.daysUntilPeak)}.` : `Buyers are shopping now; ${d(w.daysRemaining)} of selling left.` };
}

export const SEASONAL_PHASE_LABELS: Record<SeasonalPhase, string> = {
  upcoming: "Upcoming",
  research: "Research window",
  selling: "Selling window",
  closing: "Closing soon",
  closed: "Closed",
};

export const LATE_ENTRY_RISK_LABELS: Record<LateEntryRisk, string> = {
  LOW: "LOW",
  MEDIUM: "MEDIUM",
  HIGH: "HIGH",
  TOO_LATE: "TOO LATE",
};

/** Parse a `?view=` value; anything unrecognised falls back to NOW. */
export function parseSeasonalView(value: unknown): SeasonalView {
  const v = (Array.isArray(value) ? value[0] : value) as unknown;
  if (typeof v !== "string") return "NOW";
  const up = v.trim().toUpperCase().replace(/[\s-]+/g, "_");
  return (SEASONAL_VIEWS as string[]).includes(up) ? (up as SeasonalView) : "NOW";
}

// ---------------------------------------------------------------------------
// UTC day arithmetic
// ---------------------------------------------------------------------------

/** Whole days since the Unix epoch for a UTC calendar date. */
function ymd(y: number, m: number, d: number): number {
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d); // unlike Date.UTC, keeps years 0–99 as-is
  return Math.round(t.getTime() / DAY_MS);
}
const iso = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const dayOf = (isoDate: string) => Math.round(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
const weekday = (day: number) => new Date(day * DAY_MS).getUTCDay(); // 0 = Sunday

/** The Gregorian computus and ISO dates are only meaningful in this range. */
export const MIN_CALENDAR_YEAR = 1583;
export const MAX_CALENDAR_YEAR = 9999;
const yearSupported = (y: number) => Number.isInteger(y) && y >= MIN_CALENDAR_YEAR && y <= MAX_CALENDAR_YEAR;

/** UTC calendar day of a Date, or null for an invalid / unsupported date. */
function toDay(d: Date): number | null {
  const t = d instanceof Date ? d.getTime() : Number.NaN;
  if (!Number.isFinite(t)) return null;
  const y = d.getUTCFullYear();
  // keep one year of slack either side for the previous/next instance lookups
  return y > MIN_CALENDAR_YEAR && y < MAX_CALENDAR_YEAR - 1 ? Math.floor(t / DAY_MS) : null;
}

/** The nth (1-based) given weekday (0 = Sunday) of a month. */
function nthWeekday(year: number, month: number, dow: number, n: number): number {
  const first = ymd(year, month, 1);
  const offset = (dow - weekday(first) + 7) % 7;
  return first + offset + (n - 1) * 7;
}

function lastDayOfFebruary(year: number): number {
  return ymd(year, 3, 1) - 1;
}

function easterDay(year: number): number {
  // Anonymous Gregorian algorithm (Meeus/Jones/Butcher).
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(year, month, day);
}

/** Easter Sunday (anonymous Gregorian computus), "YYYY-MM-DD". */
export const easterSunday = (year: number) => iso(easterDay(year));
/** UK Mother's Day = Mothering Sunday = Easter Sunday − 21 days. */
export const motheringSunday = (year: number) => iso(easterDay(year) - 21);
/** UK Father's Day = third Sunday of June. */
export const fathersDayUK = (year: number) => iso(nthWeekday(year, 6, 0, 3));
/** Black Friday = the Friday after the fourth Thursday of November. */
export const blackFriday = (year: number) => iso(nthWeekday(year, 11, 4, 4) + 1);
/** Cyber Monday = the Monday after Black Friday. */
export const cyberMonday = (year: number) => iso(nthWeekday(year, 11, 4, 4) + 4);

// ---------------------------------------------------------------------------
// Event definitions
// ---------------------------------------------------------------------------

type Certainty = "fixed" | "computed" | "season";

interface Keywords {
  /** Terms that define the event ("halloween", "christmas"). */
  strong: string[];
  /** Associated terms ("fan", "planner"); multi-word phrases count for more than single words. */
  weak: string[];
  /** Phrases removed before matching so they can't trigger a keyword ("fan heater" ≠ summer fan). */
  exclude?: string[];
}

interface Instance {
  researchStart: number;
  sellingStart: number;
  peak: number;
  sellingEnd: number;
}

interface EventDef {
  id: string;
  name: string;
  kind: "event" | "season";
  certainty: Certainty;
  buyerNote: string;
  /** Extra calendar facts explaining the window shape (shown as reasons). */
  notes: string[];
  keywords: Keywords;
  /** The instance whose peak falls in `year`. */
  instance: (year: number) => Instance;
}

/** Gift/occasion events: online orders must arrive before the day, so selling ends two days before. */
const ORDER_BY_DAYS = 2;

const EVENTS: EventDef[] = [
  {
    id: "new-year",
    name: "New Year & resolutions",
    kind: "event",
    certainty: "fixed",
    buyerNote: "Resolution purchases — fitness, organisation, planners and healthy-eating kit — start between Christmas and New Year and taper through January.",
    notes: ["Resolution buying runs through January, so the selling window continues after New Year's Day."],
    keywords: {
      strong: ["new year", "resolution", "planner", "diary"],
      weak: ["journal", "yoga mat", "dumbbell", "kettlebell", "resistance band", "skipping rope", "fitness", "gym", "home gym", "workout", "exercise", "protein shaker", "meal prep", "bathroom scale", "organiser", "organizer", "drawer organiser", "label maker", "habit tracker"],
      exclude: ["exercise book"],
    },
    instance: (y) => ({ researchStart: ymd(y - 1, 11, 15), sellingStart: ymd(y - 1, 12, 26), peak: ymd(y, 1, 1), sellingEnd: ymd(y, 1, 31) }),
  },
  {
    id: "winter",
    name: "Winter",
    kind: "season",
    certainty: "season",
    buyerNote: "Weather-driven: heaters, thermals, de-icers and draught excluders move with cold snaps, which can arrive before December. Timing varies from year to year.",
    notes: ["Meteorological winter (December to February); the typical peak shown is mid-January."],
    keywords: {
      strong: ["winter", "thermal", "de-icer", "deicer", "ice scraper", "heater", "heating", "electric blanket", "hand warmer", "heated throw", "heated blanket", "draught excluder", "hot water bottle", "fan heater"],
      weak: ["fleece", "radiator", "oil filled radiator", "dehumidifier", "snow", "snow shovel", "windscreen cover", "frost cover", "gloves", "beanie", "scarf", "thermal socks", "slipper", "heated", "blanket", "throw"],
      exclude: ["patio heater", "patio heating"],
    },
    instance: (y) => ({ researchStart: ymd(y - 1, 10, 15), sellingStart: ymd(y - 1, 12, 1), peak: ymd(y, 1, 15), sellingEnd: lastDayOfFebruary(y) }),
  },
  {
    id: "valentines",
    name: "Valentine's Day",
    kind: "event",
    certainty: "fixed",
    buyerNote: "Mostly last-minute gifting for partners; personalisation and guaranteed delivery before 14 February matter more than price.",
    notes: ["Online orders need to arrive before 14 February, so the selling window closes a couple of days earlier."],
    keywords: {
      strong: ["valentine", "galentine"],
      weak: ["heart", "love", "romantic", "couple", "i love you", "rose", "red roses", "teddy bear", "for her", "for him", "anniversary", "love heart"],
      exclude: ["heart rate", "heart monitor", "heart health", "rose gold"],
    },
    instance: (y) => ({ researchStart: ymd(y, 1, 2), sellingStart: ymd(y, 1, 20), peak: ymd(y, 2, 14), sellingEnd: ymd(y, 2, 14) - ORDER_BY_DAYS }),
  },
  {
    id: "mothers-day",
    name: "Mother's Day (Mothering Sunday)",
    kind: "event",
    certainty: "computed",
    buyerNote: "UK Mother's Day is Mothering Sunday, three weeks before Easter — not the US May date — so keep listings and wording UK-specific. Gifting, pampering and keepsakes.",
    notes: ["Date computed as Easter Sunday minus 21 days.", "Online orders need to arrive before the Sunday, so the selling window closes a couple of days earlier."],
    keywords: {
      strong: ["mothers day", "mothering sunday", "for mum", "best mum", "mum gift", "gifts for mum", "mum birthday"],
      weak: ["mum", "mummy", "mam", "nan", "nanny", "grandma", "bouquet", "pamper", "pamper set", "spa gift", "bath gift set", "keepsake", "for her"],
    },
    instance: (y) => {
      const peak = easterDay(y) - 21;
      return { researchStart: peak - 42, sellingStart: peak - 21, peak, sellingEnd: peak - ORDER_BY_DAYS };
    },
  },
  {
    id: "spring-garden",
    name: "Spring & garden season",
    kind: "season",
    certainty: "season",
    buyerNote: "Gardening and outdoor-tidy purchases start with the first warm weekends and bank holidays; strongly weather-dependent.",
    notes: ["Broad season (March to May); the typical peak shown is mid-April."],
    keywords: {
      strong: ["garden", "gardening", "seeds", "raised bed", "greenhouse", "lawn"],
      weak: ["planter", "plant pot", "compost", "hose", "hosepipe", "hose reel", "pruning", "secateurs", "bird feeder", "patio", "decking", "weed", "weeding", "trowel", "watering can", "solar lights", "lawn mower", "strimmer", "grass seed", "garden furniture", "outdoor", "spring"],
      exclude: ["home and garden", "spring loaded", "box spring"],
    },
    instance: (y) => ({ researchStart: ymd(y, 1, 25), sellingStart: ymd(y, 3, 1), peak: ymd(y, 4, 15), sellingEnd: ymd(y, 5, 31) }),
  },
  {
    id: "easter",
    name: "Easter",
    kind: "event",
    certainty: "computed",
    buyerNote: "Families buy decorations, egg-hunt kits, baskets and spring crafts; avoid perishable chocolate and food when dropshipping.",
    notes: ["Date computed with the anonymous Gregorian computus, so it moves between late March and late April.", "Online orders need to arrive before Easter Sunday, so the selling window closes a couple of days earlier."],
    keywords: {
      strong: ["easter", "egg hunt", "easter egg", "easter basket", "easter bunny"],
      weak: ["bunny", "spring wreath", "egg decorating", "chick decorations"],
    },
    instance: (y) => {
      const peak = easterDay(y);
      return { researchStart: peak - 49, sellingStart: peak - 28, peak, sellingEnd: peak - ORDER_BY_DAYS };
    },
  },
  {
    id: "festival-camping",
    name: "Festival & camping season",
    kind: "season",
    certainty: "season",
    buyerNote: "Campers and festival-goers buy compact, durable, cheap kit in the run-up to big weekends; lightweight and portable products suit this window.",
    notes: ["Broad season (May to August); the typical peak shown is late June."],
    keywords: {
      strong: ["festival", "camping", "tent", "sleeping bag"],
      weak: ["camping chair", "head torch", "headtorch", "power bank", "portable charger", "roll mat", "camping stove", "wellies", "wellington boots", "poncho", "bum bag", "bucket hat", "gazebo", "cool box", "lantern", "solar charger", "air mattress", "airbed", "glitter"],
    },
    instance: (y) => ({ researchStart: ymd(y, 3, 1), sellingStart: ymd(y, 5, 1), peak: ymd(y, 6, 25), sellingEnd: ymd(y, 8, 31) }),
  },
  {
    id: "wedding",
    name: "Wedding season",
    kind: "season",
    certainty: "season",
    buyerNote: "Weddings, hen and stag parties: buyers want décor, favours and accessories in bulk, often personalised, and order weeks ahead.",
    notes: ["Broad season (May to September); the typical peak shown is early July."],
    keywords: {
      strong: ["wedding", "bridal", "bride", "groom", "bridesmaid", "hen party", "hen do", "stag do", "stag party"],
      weak: ["mr and mrs", "confetti", "cake topper", "guest book", "favour", "table decorations", "engagement", "veil"],
    },
    instance: (y) => ({ researchStart: ymd(y, 3, 1), sellingStart: ymd(y, 5, 1), peak: ymd(y, 7, 1), sellingEnd: ymd(y, 9, 30) }),
  },
  {
    id: "fathers-day",
    name: "Father's Day",
    kind: "event",
    certainty: "computed",
    buyerNote: "UK Father's Day is the third Sunday in June. Gadgets, tools, BBQ accessories and personalised gifts; many buyers shop in the final week.",
    notes: ["Date computed as the third Sunday of June.", "Online orders need to arrive before the Sunday, so the selling window closes a couple of days earlier."],
    keywords: {
      strong: ["fathers day", "for dad", "best dad", "dad gift", "gifts for dad", "dad birthday"],
      weak: ["dad", "daddy", "grandad", "grandpa", "gifts for men", "for him", "multi tool", "multitool", "bbq tool", "wallet", "beer", "whisky"],
    },
    instance: (y) => {
      const peak = nthWeekday(y, 6, 0, 3);
      return { researchStart: peak - 42, sellingStart: peak - 21, peak, sellingEnd: peak - ORDER_BY_DAYS };
    },
  },
  {
    id: "summer",
    name: "Summer",
    kind: "season",
    certainty: "season",
    buyerNote: "Heatwave items (fans, cooling, paddling pools) can sell out quickly when hot weather arrives; travel and outdoor items run all summer. Highly weather-dependent.",
    notes: ["Meteorological summer (June to August); the typical peak shown is mid-July."],
    keywords: {
      strong: ["summer", "desk fan", "portable fan", "handheld fan", "tower fan", "pedestal fan", "neck fan", "air cooler", "paddling pool", "sun lounger", "beach"],
      weak: ["fan", "sunglasses", "swim", "swimming", "swimsuit", "swimwear", "bbq", "barbecue", "picnic", "cool box", "cooler bag", "travel", "suitcase", "luggage", "sun hat", "parasol", "inflatable", "water gun", "water pistol", "hammock", "insect repellent", "mosquito", "gazebo", "outdoor", "garden furniture", "ice lolly"],
      exclude: ["fan heater", "fan oven", "fan forced", "fan assisted", "ceiling fan light"],
    },
    instance: (y) => ({ researchStart: ymd(y, 4, 1), sellingStart: ymd(y, 6, 1), peak: ymd(y, 7, 15), sellingEnd: ymd(y, 8, 31) }),
  },
  {
    id: "back-to-school",
    name: "Back to school",
    kind: "season",
    certainty: "season",
    buyerNote: "Parents buy uniforms, bags, stationery and lunch kit through August; Scottish schools return mid-August, English and Welsh schools in early September.",
    notes: ["Term dates differ by nation and local authority, so the window is approximate."],
    keywords: {
      strong: ["back to school", "school uniform", "school bag", "school shoes", "pencil case", "lunch box", "lunchbox", "stationery"],
      weak: ["school", "backpack", "rucksack", "calculator", "uniform", "name labels", "name stickers", "geometry set", "highlighter", "notebook", "exercise book", "pens", "ruler"],
      exclude: ["old school"],
    },
    instance: (y) => ({ researchStart: ymd(y, 7, 1), sellingStart: ymd(y, 8, 10), peak: ymd(y, 8, 28), sellingEnd: ymd(y, 9, 7) }),
  },
  {
    id: "freshers",
    name: "University move-in & freshers",
    kind: "season",
    certainty: "season",
    buyerNote: "Students and parents buy kitchen, bedding and storage starter kits for halls before September move-in.",
    notes: ["Move-in dates vary by university; most fall in mid-to-late September."],
    keywords: {
      strong: ["freshers", "university", "uni", "student", "dorm", "halls"],
      weak: ["desk lamp", "single duvet", "mini fridge", "kettle", "toaster", "laundry bag", "laundry basket", "extension lead", "storage box", "door stop", "doorstop", "saucepan set", "cookware set", "clothes airer", "bedding set", "fairy lights"],
    },
    instance: (y) => ({ researchStart: ymd(y, 7, 15), sellingStart: ymd(y, 8, 25), peak: ymd(y, 9, 20), sellingEnd: ymd(y, 9, 30) }),
  },
  {
    id: "halloween",
    name: "Halloween",
    kind: "event",
    certainty: "fixed",
    buyerNote: "Costumes, decorations and pumpkin-carving supplies are bought in the final weeks; buyers want items to arrive before weekend parties, so fast dispatch matters.",
    notes: ["Online orders need to arrive before 31 October, so the selling window closes a couple of days earlier."],
    keywords: {
      strong: ["halloween", "pumpkin", "pumpkin carving", "trick or treat", "fancy dress", "costume", "spooky", "haunted"],
      weak: ["witch", "skeleton", "ghost", "cobweb", "spider web", "zombie", "vampire", "skull", "bat decorations", "fake blood", "face paint", "carving kit"],
      exclude: ["costume jewellery", "costume jewelry"],
    },
    instance: (y) => ({ researchStart: ymd(y, 9, 1), sellingStart: ymd(y, 9, 22), peak: ymd(y, 10, 31), sellingEnd: ymd(y, 10, 31) - ORDER_BY_DAYS }),
  },
  {
    id: "bonfire-night",
    name: "Bonfire Night",
    kind: "event",
    certainty: "fixed",
    buyerNote: "Fireworks themselves are restricted items on most marketplaces — focus on accessories such as glow sticks, ear defenders and warm outdoor wear. Purchases are last-minute.",
    notes: ["Online orders need to arrive before 5 November, so the selling window closes a couple of days earlier."],
    keywords: {
      strong: ["bonfire", "bonfire night", "guy fawkes", "firework", "sparkler"],
      weak: ["glow stick", "ear defenders", "pet calming", "toffee apple"],
    },
    instance: (y) => ({ researchStart: ymd(y, 9, 25), sellingStart: ymd(y, 10, 15), peak: ymd(y, 11, 5), sellingEnd: ymd(y, 11, 5) - ORDER_BY_DAYS }),
  },
  {
    id: "black-friday",
    name: "Black Friday & Cyber Monday",
    kind: "event",
    certainty: "computed",
    buyerNote: "Shoppers compare prices hard and expect visible discounts; deals often start in mid-November and run to Cyber Monday. Check your price floor before discounting.",
    notes: ["Black Friday computed as the Friday after the fourth Thursday of November; the window ends on Cyber Monday."],
    keywords: {
      strong: ["black friday", "cyber monday"],
      weak: ["air fryer", "headphones", "earbuds", "smart watch", "smartwatch", "bluetooth speaker", "robot vacuum", "electric toothbrush", "gaming", "gaming headset", "smart home", "smart plug", "android tablet", "kids tablet", "drawing tablet", "laptop", "games console", "drone", "soundbar", "coffee machine", "kitchen appliance"],
    },
    instance: (y) => {
      const bf = nthWeekday(y, 11, 4, 4) + 1;
      return { researchStart: bf - 56, sellingStart: bf - 14, peak: bf, sellingEnd: bf + 3 };
    },
  },
  {
    id: "christmas",
    name: "Christmas",
    kind: "event",
    certainty: "fixed",
    buyerNote: "Gift buying builds through November and peaks in early-to-mid December; buyers care about delivery before Christmas, gift-ready presentation and clear returns.",
    notes: ["The selling window ends around 20 December, the last UK standard-post dates — after that, deliveries before Christmas can't be relied on."],
    keywords: {
      strong: ["christmas", "xmas", "advent", "advent calendar", "stocking filler", "secret santa", "santa", "reindeer", "nativity", "tinsel", "bauble", "christmas tree", "christmas jumper", "elf on the shelf"],
      weak: ["gift set", "gift", "festive", "snow globe", "fairy lights", "wrapping paper", "christmas crackers", "stocking", "gift box", "gifts for him", "gifts for her"],
    },
    instance: (y) => ({ researchStart: ymd(y, 10, 1), sellingStart: ymd(y, 11, 1), peak: ymd(y, 12, 25), sellingEnd: ymd(y, 12, 20) }),
  },
  {
    id: "boxing-day",
    name: "Boxing Day & January sales",
    kind: "event",
    certainty: "fixed",
    buyerNote: "Deal-seeking shoppers, gift-card spending and self-purchases after Christmas; bedding and homeware 'white sales' are traditional in January.",
    notes: ["Sales start on Boxing Day and run through January."],
    keywords: {
      strong: ["boxing day", "january sale"],
      weak: ["duvet", "bedding", "bed sheet", "towel", "mattress", "pillow", "homeware"],
    },
    instance: (y) => ({ researchStart: ymd(y, 12, 1), sellingStart: ymd(y, 12, 26), peak: ymd(y, 12, 26), sellingEnd: ymd(y + 1, 1, 31) }),
  },
];

const EVENT_BY_ID = new Map(EVENTS.map((e) => [e.id, e]));

export const SEASONAL_EVENT_IDS: string[] = EVENTS.map((e) => e.id);

const CERTAINTY_CONFIDENCE: Record<Certainty, Confidence> = {
  fixed: { level: "VERY_HIGH", score: 95, reasons: ["Fixed calendar date — the same every year"] },
  computed: { level: "HIGH", score: 85, reasons: ["Date computed from calendar rules — certain, but it moves each year"] },
  season: { level: "MEDIUM", score: 60, reasons: ["Broad season — real timing shifts with weather, region and term dates"] },
};

const keywordList = (k: Keywords) => [...new Set([...k.strong, ...k.weak])];

function entryFor(def: EventDef, i: Instance): SeasonalCalendarEntry {
  const c = CERTAINTY_CONFIDENCE[def.certainty];
  return {
    eventId: def.id,
    name: def.name,
    kind: def.kind,
    researchStart: iso(i.researchStart),
    sellingStart: iso(i.sellingStart),
    peak: iso(i.peak),
    sellingEnd: iso(i.sellingEnd),
    confidence: { ...c, reasons: [...c.reasons] },
    buyerNote: def.buyerNote,
    keywords: keywordList(def.keywords),
  };
}

/** All UK seasonal events/periods whose peak falls in `year`, in peak order. */
export function ukSeasonalCalendar(year: number): SeasonalCalendarEntry[] {
  if (!yearSupported(year)) return [];
  return EVENTS.map((e) => entryFor(e, e.instance(year))).sort((a, b) => a.peak.localeCompare(b.peak) || a.eventId.localeCompare(b.eventId));
}

// ---------------------------------------------------------------------------
// Phase, late-entry risk and reasons
// ---------------------------------------------------------------------------

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const inDays = (n: number) => (n === 0 ? "today" : n > 0 ? `in ${plural(n, "day")}` : `${plural(-n, "day")} ago`);

function phaseFor(today: number, i: Instance): SeasonalPhase {
  if (today < i.researchStart) return "upcoming";
  if (today < i.sellingStart) return "research";
  if (today <= i.sellingEnd) return i.sellingEnd - today <= CLOSING_SOON_DAYS ? "closing" : "selling";
  return "closed";
}

/** Selling days still reachable after the sourcing + listing lead time. */
function reachableSellingDays(today: number, i: Instance): number {
  return Math.max(0, i.sellingEnd - Math.max(today + LISTING_LEAD_DAYS, i.sellingStart));
}

function riskFor(today: number, i: Instance): LateEntryRisk {
  const remaining = i.sellingEnd - today;
  if (remaining < LISTING_LEAD_DAYS) return "TOO_LATE"; // also covers a closed window
  const reachable = reachableSellingDays(today, i);
  const share = reachable / Math.max(1, i.sellingEnd - i.sellingStart);
  if (reachable < 10 || share < 0.34) return "HIGH";
  if (share < 0.67) return "MEDIUM";
  return "LOW";
}

function reasonsFor(def: EventDef, today: number, i: Instance, phase: SeasonalPhase, risk: LateEntryRisk): string[] {
  const out: string[] = [];
  const r = iso(i.researchStart);
  const s = iso(i.sellingStart);
  const e = iso(i.sellingEnd);
  const p = iso(i.peak);
  switch (phase) {
    case "upcoming":
      out.push(`Research window opens ${inDays(i.researchStart - today)} (${r}) — ${i.sellingStart - i.researchStart} days before selling starts on ${s}.`);
      break;
    case "research":
      out.push(`Research window open since ${r}; the likely selling window starts ${inDays(i.sellingStart - today)} (${s}) — source and prepare listings now.`);
      break;
    case "selling":
      out.push(`Selling window open (${s} to ${e}) with ${plural(i.sellingEnd - today, "day")} remaining.`);
      break;
    case "closing":
      out.push(`Selling window closes ${inDays(i.sellingEnd - today)} (${e}).`);
      break;
    case "closed":
      out.push(`Selling window closed on ${e}${i.peak >= today ? ` — the peak (${p}) is still ahead but new listings are unlikely to arrive in time` : ""}.`);
      break;
  }
  if (phase !== "closed") out.push(`Peak ${i.peak >= today ? inDays(i.peak - today) : `passed ${plural(today - i.peak, "day")} ago`} (${p}).`);
  const reachable = reachableSellingDays(today, i);
  const lead = `a ~${LISTING_LEAD_DAYS}-day sourcing and listing lead time`;
  if (risk === "TOO_LATE") {
    out.push(phase === "closed" ? "Late-entry risk TOO LATE: the selling window has ended." : `Late-entry risk TOO LATE: only ${plural(Math.max(0, i.sellingEnd - today), "day")} left — less than ${lead}.`);
  } else {
    out.push(`Late-entry risk ${LATE_ENTRY_RISK_LABELS[risk]}: about ${plural(reachable, "selling day")} reachable after ${lead}.`);
  }
  out.push(...def.notes);
  return out;
}

function evaluate(def: EventDef, i: Instance, today: number): SeasonalWindow {
  const phase = phaseFor(today, i);
  const risk = riskFor(today, i);
  return {
    ...entryFor(def, i),
    phase,
    daysUntilResearch: i.researchStart - today,
    daysUntilSellingStart: i.sellingStart - today,
    daysUntilPeak: i.peak - today,
    daysRemaining: Math.max(0, i.sellingEnd - today),
    lateEntryRisk: risk,
    reasons: reasonsFor(def, today, i, phase, risk),
  };
}

/**
 * Evaluate one calendar entry against a date (phase, days, late-entry risk, reasons).
 * Unknown event ids or an invalid date return null.
 */
export function evaluateSeasonalWindow(entry: Pick<SeasonalCalendarEntry, "eventId" | "researchStart" | "sellingStart" | "peak" | "sellingEnd">, now: Date): SeasonalWindow | null {
  const def = EVENT_BY_ID.get(entry.eventId);
  const today = toDay(now);
  if (!def || today === null) return null;
  const i: Instance = { researchStart: dayOf(entry.researchStart), sellingStart: dayOf(entry.sellingStart), peak: dayOf(entry.peak), sellingEnd: dayOf(entry.sellingEnd) };
  if (![i.researchStart, i.sellingStart, i.peak, i.sellingEnd].every(Number.isFinite)) return null;
  return evaluate(def, i, today);
}

// ---------------------------------------------------------------------------
// Windows for a date
// ---------------------------------------------------------------------------

/** Still relevant today: research/selling not over, or the order-by date passed but the peak hasn't. */
const stillRelevant = (today: number, i: Instance) => i.sellingEnd >= today || i.peak >= today;

/** The earliest instance of an event that is relevant within [today, today + horizon]. */
function instanceWithin(def: EventDef, today: number, horizon: number): Instance | null {
  const year = new Date(today * DAY_MS).getUTCFullYear();
  for (let y = year - 1; y <= year + 2; y++) {
    const i = def.instance(y);
    if (stillRelevant(today, i) && i.researchStart <= today + horizon) return i;
  }
  return null;
}

const PHASE_RANK: Record<SeasonalPhase, number> = { closing: 0, selling: 0, research: 0, upcoming: 1, closed: 3 };

/**
 * Days until the next thing the seller must do: be listed before selling starts (research),
 * enter before the lead time runs out (selling), or start researching (upcoming).
 */
function urgencyDays(w: SeasonalWindow): number {
  switch (w.phase) {
    case "research":
      return w.daysUntilSellingStart;
    case "selling":
    case "closing":
      return w.daysRemaining - LISTING_LEAD_DAYS;
    case "upcoming":
      return w.daysUntilResearch;
    default:
      return w.daysUntilPeak;
  }
}

function urgencyRank(w: SeasonalWindow): number {
  if (w.phase === "closed") return 3;
  if (w.lateEntryRisk === "TOO_LATE") return 2;
  return PHASE_RANK[w.phase];
}

export function compareByUrgency(a: SeasonalWindow, b: SeasonalWindow): number {
  return urgencyRank(a) - urgencyRank(b) || urgencyDays(a) - urgencyDays(b) || a.peak.localeCompare(b.peak) || a.eventId.localeCompare(b.eventId);
}

/**
 * Seasonal windows for a date, sorted by urgency.
 *  - NOW: events whose research or selling window contains today (plus events whose
 *    order-by date has just passed while the peak is still ahead, shown as "closed").
 *  - NEXT_30/60/90: everything in NOW plus events whose research window opens within
 *    the horizon.
 */
export function seasonalWindows(now: Date, view: SeasonalView): SeasonalWindow[] {
  const today = toDay(now);
  if (today === null) return [];
  const horizon = SEASONAL_VIEW_HORIZON_DAYS[view] ?? 0;
  const out: SeasonalWindow[] = [];
  for (const def of EVENTS) {
    const i = instanceWithin(def, today, horizon);
    if (i) out.push(evaluate(def, i, today));
  }
  return out.sort(compareByUrgency);
}

export function windowOpenedBetween(w: Pick<SeasonalWindow, "researchStart">, from: Date, to: Date): boolean {
  const f = toDay(from);
  const t = toDay(to);
  const r = dayOf(w.researchStart);
  if (f === null || t === null || !Number.isFinite(r)) return false;
  return r > f && r <= t;
}

export function windowClosingWithin(w: Pick<SeasonalWindow, "sellingEnd">, now: Date, days: number): boolean {
  const today = toDay(now);
  const e = dayOf(w.sellingEnd);
  if (today === null || !Number.isFinite(e) || !Number.isFinite(days)) return false;
  const left = e - today;
  return left >= 0 && left <= days;
}

// ---------------------------------------------------------------------------
// Product relevance (keyword matching — never demand)
// ---------------------------------------------------------------------------

function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface CompiledTerm {
  display: string;
  weight: number;
  re: RegExp;
  len: number;
}

interface CompiledEvent {
  def: EventDef;
  terms: CompiledTerm[];
  exclude: RegExp[];
}

const termRe = (norm: string) => new RegExp(`(^| )${escapeRe(norm)}(?:s|es)?(?= |$)`, "g");

const COMPILED: CompiledEvent[] = EVENTS.map((def) => {
  const seen = new Set<string>();
  const terms: CompiledTerm[] = [];
  const add = (t: string, strong: boolean) => {
    const norm = normalise(t);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    const multi = norm.includes(" ");
    terms.push({ display: t, weight: strong ? 1 : multi ? 0.7 : 0.5, re: termRe(norm), len: norm.length });
  };
  def.keywords.strong.forEach((t) => add(t, true));
  def.keywords.weak.forEach((t) => add(t, false));
  terms.sort((a, b) => b.len - a.len);
  return { def, terms, exclude: (def.keywords.exclude ?? []).map((x) => termRe(normalise(x))) };
});

const FIELD_WEIGHT = { title: 1, category: 0.5, features: 0.4 } as const;
/** How much one fully weighted match contributes (diminishing returns for more matches). */
const MATCH_STRENGTH = 0.75;
/** Below this, a match is too weak to call the product seasonal. */
const MIN_RELEVANCE = 20;

function matchField(ev: CompiledEvent, raw: string): Array<{ display: string; weight: number }> {
  let text = normalise(raw);
  if (!text) return [];
  for (const x of ev.exclude) text = text.replace(x, "$1 | ");
  const found: Array<{ display: string; weight: number }> = [];
  for (const t of ev.terms) {
    t.re.lastIndex = 0;
    if (t.re.test(text)) {
      found.push({ display: t.display, weight: t.weight });
      t.re.lastIndex = 0;
      text = text.replace(t.re, "$1 | "); // consume so shorter terms can't re-match inside
    }
    t.re.lastIndex = 0;
  }
  return found;
}

function relevanceFor(ev: CompiledEvent, product: SeasonalProductInput): { relevance: number; matchedTerms: string[] } {
  const best = new Map<string, number>();
  const note = (display: string, c: number) => best.set(display, Math.max(best.get(display) ?? 0, c));
  for (const m of matchField(ev, product.title ?? "")) note(m.display, m.weight * FIELD_WEIGHT.title);
  if (product.category) for (const m of matchField(ev, product.category)) note(m.display, m.weight * FIELD_WEIGHT.category);
  for (const f of product.features ?? []) if (typeof f === "string") for (const m of matchField(ev, f)) note(m.display, m.weight * FIELD_WEIGHT.features);
  if (!best.size) return { relevance: 0, matchedTerms: [] };
  const entries = [...best.entries()].sort((a, b) => b[1] - a[1]);
  const miss = entries.reduce((p, [, c]) => p * (1 - MATCH_STRENGTH * clamp01(c)), 1);
  const relevance = Math.round(clamp(100 * (1 - miss), 0, 100));
  if (relevance < MIN_RELEVANCE) return { relevance: 0, matchedTerms: [] };
  return { relevance, matchedTerms: entries.map(([d]) => d) };
}

/**
 * Seasonal events a product is relevant to (keyword/phrase matches in title, category and
 * features), limited to windows that are live or open their research window within
 * `horizonDays`. Only events with relevance > 0, best first.
 */
export function productSeasonality(product: SeasonalProductInput, now: Date, horizonDays = 120): ProductSeasonalMatch[] {
  const today = toDay(now);
  if (today === null || !product || typeof product.title !== "string") return [];
  const horizon = Number.isFinite(horizonDays) ? Math.max(0, Math.floor(horizonDays)) : 120;
  const out: ProductSeasonalMatch[] = [];
  for (const ev of COMPILED) {
    const { relevance, matchedTerms } = relevanceFor(ev, product);
    if (relevance <= 0) continue;
    const i = instanceWithin(ev.def, today, horizon);
    if (!i) continue;
    out.push({ ...evaluate(ev.def, i, today), relevance, matchedTerms });
  }
  return out.sort((a, b) => b.relevance - a.relevance || timingScore(b) - timingScore(a) || compareByUrgency(a, b));
}

// ---------------------------------------------------------------------------
// Timing favourability for a product
// ---------------------------------------------------------------------------

/** 0–100: how good the timing of one window is for starting now (calendar-only). */
export function timingScore(w: Pick<SeasonalWindow, "phase" | "lateEntryRisk" | "daysUntilResearch">): number {
  if (w.phase === "closed" || w.lateEntryRisk === "TOO_LATE") return w.phase === "closed" ? 5 : 10;
  if (w.phase === "upcoming") {
    const d = w.daysUntilResearch;
    if (d <= 14) return 75;
    if (d <= 45) return 60;
    if (d <= 90) return 45;
    if (d <= 180) return 30;
    return 20;
  }
  const byRisk: Record<Exclude<LateEntryRisk, "TOO_LATE">, number> = { LOW: w.phase === "research" ? 90 : 85, MEDIUM: 62, HIGH: 35 };
  return byRisk[w.lateEntryRisk];
}

/** Weak matches pull the timing score towards neutral (50); full weight from relevance 70. */
const adjustedScore = (m: ProductSeasonalMatch) => {
  const w = clamp01(m.relevance / 70);
  return Math.round(clamp(timingScore(m) * w + 50 * (1 - w), 0, 100));
};

function fieldsChecked(p: SeasonalProductInput): number {
  return (p.title?.trim() ? 1 : 0) + (p.category?.trim() ? 1 : 0) + ((p.features ?? []).some((f) => typeof f === "string" && f.trim()) ? 1 : 0);
}

function capConfidence(c: Confidence, max: ConfidenceLevel, maxScore: number, reasons: string[]): Confidence {
  const level = weakestLevel(c.level, max);
  return { level, score: Math.min(c.score, maxScore), reasons };
}

const quoteTerms = (terms: string[]) => terms.slice(0, 3).map((t) => `“${t}”`).join(", ");

function timingReason(m: ProductSeasonalMatch): Reason {
  const label = "Timing";
  switch (m.phase) {
    case "upcoming":
      return { label, detail: `${m.name} research window opens ${inDays(m.daysUntilResearch)} (${m.researchStart}).`, impact: m.daysUntilResearch <= OPENING_SOON_DAYS ? "positive" : "neutral" };
    case "research":
      return { label, detail: `${m.name} research window is open; selling starts ${inDays(m.daysUntilSellingStart)} (${formatDay(m.sellingStart)}) — a good time to source and list.`, impact: "positive" };
    case "closed":
      return { label, detail: `${m.name} selling window closed on ${formatDay(m.sellingEnd)}.`, impact: "negative" };
    default: {
      const impact = m.lateEntryRisk === "LOW" ? "positive" : m.lateEntryRisk === "MEDIUM" ? "neutral" : "negative";
      const tail = m.lateEntryRisk === "TOO_LATE" ? ` — less than the ~${LISTING_LEAD_DAYS}-day sourcing and listing lead time` : "";
      return { label, detail: `${m.name} selling window ends ${inDays(m.daysRemaining)} (${formatDay(m.sellingEnd)})${tail}; late-entry risk ${LATE_ENTRY_RISK_LABELS[m.lateEntryRisk]}.`, impact };
    }
  }
}

function summaryFor(m: ProductSeasonalMatch): string {
  switch (m.phase) {
    case "upcoming":
      return `${m.name}: research window opens ${inDays(m.daysUntilResearch)} — calendar timing only, not demand.`;
    case "research":
      return `${m.name}: research window open, selling starts ${inDays(m.daysUntilSellingStart)} — good timing to source and list.`;
    case "closed":
      return `${m.name}: selling window has closed — too late for this year.`;
    default:
      return m.lateEntryRisk === "TOO_LATE"
        ? `${m.name}: only ${plural(m.daysRemaining, "day")} of selling left — too late to source and list.`
        : `${m.name}: selling window open, ${plural(m.daysRemaining, "day")} left — ${LATE_ENTRY_RISK_LABELS[m.lateEntryRisk].toLowerCase()} late-entry risk.`;
  }
}

/**
 * How favourable the calendar timing is for this product right now. Evergreen products
 * (no seasonal keywords) get `score: null, evergreen: true` — neutral, never a penalty.
 */
export function seasonalRelevance(product: SeasonalProductInput, now: Date): SeasonalRelevance {
  const today = toDay(now);
  const empty = (summary: string, reason: string): SeasonalRelevance => ({
    score: null,
    evergreen: false,
    best: null,
    matches: [],
    windowOpeningSoon: false,
    windowClosingSoon: false,
    summary,
    reasons: [{ label: "Seasonality", detail: reason, impact: "neutral" }],
    confidence: { level: "INSUFFICIENT_DATA", score: 0, reasons: [reason] },
  });
  if (today === null) return empty("INSUFFICIENT DATA — invalid date.", "No valid date to compare against the seasonal calendar.");
  if (!product || typeof product.title !== "string" || !product.title.trim()) return empty("INSUFFICIENT DATA — no product title to check for seasonality.", "No product title to check for seasonal keywords.");

  // A full-year horizon includes the current or next window of every matching event.
  const matches = productSeasonality(product, now, 366);
  const notDemand: Reason = { label: "Calendar only", detail: "Timing comes from the UK retail calendar — it is not a demand or sales figure.", impact: "neutral" };

  if (!matches.length) {
    const c = computeConfidence({ freshnessHours: 0, supportingPoints: fieldsChecked(product), pointsForFullSupport: 3, providerReliability: 0.8 });
    const reasons = ["No seasonal keywords in the title, category or features", "Keyword matching can miss seasonal products with unusual titles"];
    return {
      score: null,
      evergreen: true,
      best: null,
      matches: [],
      windowOpeningSoon: false,
      windowClosingSoon: false,
      summary: "Evergreen — no seasonal pattern detected, so timing is neutral (not a penalty).",
      reasons: [{ label: "Evergreen", detail: "No seasonal keywords matched the title, category or features — timing is neutral.", impact: "neutral" }, notDemand],
      confidence: capConfidence(c, "MEDIUM", 69, reasons),
    };
  }

  const ranked = [...matches].sort((a, b) => adjustedScore(b) - adjustedScore(a) || b.relevance - a.relevance || compareByUrgency(a, b));
  const best = ranked[0];
  const score = adjustedScore(best);
  const relevant = matches.filter((m) => m.relevance >= 30);
  const windowOpeningSoon = relevant.some((m) => m.phase === "upcoming" && m.daysUntilResearch <= OPENING_SOON_DAYS);
  const windowClosingSoon = relevant.some((m) => (m.phase === "selling" || m.phase === "closing") && m.daysRemaining <= CLOSING_SOON_DAYS);

  const reasons: Reason[] = [
    {
      label: "Seasonal match",
      detail: `Matches ${best.name} via ${quoteTerms(best.matchedTerms)} (relevance ${best.relevance}/100).`,
      impact: "neutral",
      weight: round2(clamp01(best.relevance / 100)),
    },
    timingReason(best),
  ];
  if (best.phase === "closed" || best.lateEntryRisk === "TOO_LATE") {
    const def = EVENT_BY_ID.get(best.eventId);
    if (def) {
      const next = nextInstanceAfter(def, dayOf(best.sellingEnd));
      if (next) reasons.push({ label: "Next window", detail: `${best.name} research opens again on ${iso(next.researchStart)} (${inDays(next.researchStart - today)}).`, impact: "neutral" });
    }
  }
  if (best.relevance < 70) reasons.push({ label: "Weak match", detail: "The seasonal match is partial, so the timing score is pulled towards neutral.", impact: "neutral" });
  const others = ranked.slice(1, 4);
  if (others.length) {
    reasons.push({
      label: "Also fits",
      detail: others.map((m) => `${m.name} (${SEASONAL_PHASE_LABELS[m.phase].toLowerCase()}, relevance ${m.relevance})`).join("; "),
      impact: "neutral",
    });
  }
  reasons.push(notDemand);

  const c = computeConfidence({ freshnessHours: 0, supportingPoints: best.matchedTerms.length, pointsForFullSupport: 2, matchQuality: best.relevance, providerReliability: 1 });
  const confReasons = [
    `Seasonal match based on ${plural(best.matchedTerms.length, "keyword")} (relevance ${best.relevance}/100)`,
    ...best.confidence.reasons,
  ];
  return {
    score,
    evergreen: false,
    best,
    matches,
    windowOpeningSoon,
    windowClosingSoon,
    summary: summaryFor(best),
    reasons,
    confidence: capConfidence(c, best.confidence.level, best.confidence.score, confReasons),
  };
}

function nextInstanceAfter(def: EventDef, afterDay: number): Instance | null {
  const year = new Date(afterDay * DAY_MS).getUTCFullYear();
  for (let y = year - 1; y <= year + 2; y++) {
    const i = def.instance(y);
    if (i.researchStart > afterDay) return i;
  }
  return null;
}
