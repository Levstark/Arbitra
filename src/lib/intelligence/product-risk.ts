import type { AnalysisResult } from "@/lib/domain/analysis";
import { isGenericBrand, normalizeBrand, significantTokens } from "@/lib/domain/text";
import type { ProductFacts } from "./core";
import { factsFromAnalysis } from "./context";

/**
 * Product-level risk detection (pure, offline).
 *
 * Looks ONLY at what we actually know about the product — title, brand, category,
 * specifications and feature bullets — plus (optionally) the titles of marketplace
 * listings Arbitra matched. Matching is keyword/phrase based with word boundaries, so
 * every finding is a HEURISTIC with its evidence attached. Nothing here is legal advice:
 * findings say "check the rules for…", never "this is illegal".
 */

export type ProductRiskCode = "SAFETY_COMPLIANCE" | "IP_VERO" | "RETURN_RISK" | "DIFFICULT_SHIPPING" | "LOW_DIFFERENTIATION";
export type RiskSeverity = 1 | 2 | 3;

export interface ProductRiskFinding {
  code: ProductRiskCode;
  /** 1 = note, 2 = check before listing, 3 = serious. */
  severity: RiskSeverity;
  title: string;
  detail: string;
  /** What triggered the finding (matched terms, specs, counts) — never invented. */
  evidence: string[];
  /**
   * Id of the evidence family behind the finding (e.g. "lithium-battery"). Findings that
   * share a trigger come from the SAME evidence and must not be treated as independent.
   */
  trigger: string;
}

export const PRODUCT_RISK_LABELS: Record<ProductRiskCode, string> = {
  SAFETY_COMPLIANCE: "Safety & compliance",
  IP_VERO: "IP / VeRO",
  RETURN_RISK: "Return risk",
  DIFFICULT_SHIPPING: "Difficult shipping",
  LOW_DIFFERENTIATION: "Low differentiation",
};

export const PRODUCT_RISK_DISCLAIMER = "Heuristic keyword checks on the product's own title, category and specifications — not legal advice. Always check the current rules yourself.";

/** A marketplace listing seen in the analysis, used only to count near-identical titles. */
export interface MarketListingTitle {
  title: string;
  brand: string | null;
  role: "competitor" | "similar";
}

export interface ProductRiskInput {
  facts: Pick<ProductFacts, "title" | "brand" | "category" | "specs" | "features">;
  /** Matched marketplace listings (competitor + similar). Omit/null when unknown. */
  market?: { listings: MarketListingTitle[] } | null;
}

// ---------------------------------------------------------------------------
// Text matching
// ---------------------------------------------------------------------------

function norm(text: string): string {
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

interface Field {
  label: "Title" | "Category" | "Spec" | "Feature";
  raw: string;
  text: string;
  key?: string;
}

function fieldsOf(facts: ProductRiskInput["facts"]): Field[] {
  const out: Field[] = [];
  const push = (label: Field["label"], raw: string | null | undefined, key?: string) => {
    if (typeof raw !== "string" || !raw.trim()) return;
    out.push({ label, raw: raw.trim(), text: norm(raw), key });
  };
  push("Title", facts.title);
  push("Category", facts.category);
  for (const [k, v] of Object.entries(facts.specs ?? {})) if (typeof v === "string") push("Spec", `${k}: ${v}`, k);
  for (const f of facts.features ?? []) push("Feature", f);
  return out;
}

interface Family {
  id: string;
  code: ProductRiskCode;
  severity: RiskSeverity;
  title: string;
  detail: string;
  terms: string[];
  exclude?: string[];
  /** Allow a trailing s/es on single terms (default true). */
  plural?: boolean;
  /** Restrict to these fields (default all). */
  fields?: Field["label"][];
}

interface CompiledFamily extends Family {
  re: Array<{ term: string; re: RegExp; len: number }>;
  ex: RegExp[];
}

const termRe = (t: string, plural: boolean) => new RegExp(`(^| )${escapeRe(norm(t))}${plural ? "(?:s|es)?" : ""}(?= |$)`, "g");

function compile(f: Family): CompiledFamily {
  const plural = f.plural ?? true;
  const re = [...new Set(f.terms.map(norm).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map((t) => ({ term: t, re: termRe(t, plural), len: t.length }));
  return { ...f, re, ex: (f.exclude ?? []).map((x) => termRe(x, true)) };
}

/** Terms of a family found in a field (longest first; a match consumes its text). */
function matchTerms(f: CompiledFamily, field: Field): string[] {
  if (f.fields && !f.fields.includes(field.label)) return [];
  let text = field.text;
  for (const x of f.ex) {
    x.lastIndex = 0;
    text = text.replace(x, "$1 | ");
  }
  const hits: string[] = [];
  for (const t of f.re) {
    t.re.lastIndex = 0;
    if (t.re.test(text)) {
      hits.push(t.term);
      t.re.lastIndex = 0;
      text = text.replace(t.re, "$1 | ");
    }
    t.re.lastIndex = 0;
  }
  return hits;
}

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function evidenceFor(field: Field, terms: string[]): string {
  const quoted = terms.map((t) => `“${t}”`).join(", ");
  if (field.label === "Spec") return `Spec “${short(field.raw)}”`;
  if (field.label === "Category") return `Category “${short(field.raw)}”`;
  return `${field.label} mentions ${quoted}`;
}

/** Appliance classification needs the identity of the item, not a list of compatible appliances. */
function applianceFields(fields: Field[], heating: boolean): Field[] {
  const title = fields.find((field) => field.label === "Title");
  // A cable/strip/cover remains that product even when its title or taxonomy mentions a heater.
  if (heating && title && /\b(?:extension (?:lead|cord|cable)|power strip|socket extension|lint remover|fabric shaver|lamp|(?:heater|kettle|toaster) (?:cover|stand|base|replacement|spare))\b/.test(title.text)) return [];
  return fields.flatMap((field) => {
    if (field.label === "Feature") return [];
    if (field.label === "Spec" && !/^(?:product type|item type|appliance type|type|power source|power supply|input voltage|voltage)$/i.test(field.key ?? "")) return [];
    // Taxonomy ancestors can name unrelated appliances; only a specific leaf is identity evidence.
    const raw = field.label === "Category" ? field.raw.split(/\s*[>»|/]\s*/).at(-1)! : field.raw;
    if (field.label === "Category" && (/[,;&]/.test(raw) || norm(raw).split(" ").length > 5)) return [];
    const identity = raw.split(/\b(?:for|compatible with|suitable for|used with|use with|designed for|not for|not suitable for)\b/i)[0];
    return [{ ...field, raw: identity.trim(), text: norm(identity) }];
  });
}

function scanFamily(f: CompiledFamily, fields: Field[]): string[] {
  if (f.id === "mains-heating" || f.id === "mains-electrical") fields = applianceFields(fields, f.id === "mains-heating");
  const evidence: string[] = [];
  for (const field of fields) {
    const hits = matchTerms(f, field);
    if (hits.length) evidence.push(evidenceFor(field, hits));
  }
  return evidence;
}

// ---------------------------------------------------------------------------
// Keyword families (UK-focused; heuristic)
// ---------------------------------------------------------------------------

const FAMILIES: Family[] = [
  // ---- Safety & compliance -------------------------------------------------
  {
    id: "mains-heating",
    code: "SAFETY_COMPLIANCE",
    severity: 2,
    title: "Mains heating appliance",
    detail: "Mains-powered heating products are a common recall category. Check the rules for electrical goods sold in the UK (UKCA/CE marking, a compliant UK plug, safety instructions) and keep the supplier's conformity evidence.",
    terms: ["heater", "fan heater", "electric blanket", "heated throw", "heated blanket", "heated over blanket", "electric heated", "electric radiator", "oil filled radiator", "electric fire", "kettle", "toaster", "hair dryer", "hairdryer", "hair straightener", "hair straighteners", "curling iron", "curling wand", "steam iron", "clothes iron", "air fryer", "slow cooker", "deep fryer", "sandwich maker", "soldering iron", "glue gun", "heat gun", "induction hob", "hot plate"],
    exclude: ["patio heater cover", "heater cover"],
  },
  {
    id: "mains-electrical",
    code: "SAFETY_COMPLIANCE",
    severity: 1,
    title: "Mains-powered electrical item",
    detail: "Mains-powered items (including plug-in adaptors) must meet UK electrical safety rules. Check for UKCA/CE marking and a compliant UK plug or adaptor.",
    terms: ["mains", "mains powered", "mains adaptor", "mains adapter", "mains plug", "plug in", "uk plug", "3 pin plug", "230v", "240v", "220v", "220 240v", "ac adaptor", "ac adapter", "extension lead", "extension cord", "power strip", "multi plug"],
    exclude: ["usb extension lead", "usb extension cord", "usb extension cable"],
  },
  {
    id: "cosmetics",
    code: "SAFETY_COMPLIANCE",
    severity: 2,
    title: "Cosmetic / skincare product",
    detail: "Cosmetics sold in Great Britain need a UK Responsible Person, a safety assessment and notification before sale. Check the rules for cosmetic products and that the supplier provides this.",
    terms: ["cosmetic", "cosmetics", "skincare", "skin care", "serum", "moisturiser", "moisturizer", "face cream", "eye cream", "night cream", "body lotion", "lotion", "lipstick", "lip gloss", "mascara", "eyeliner", "eyeshadow", "eye shadow", "nail polish", "gel polish", "perfume", "eau de parfum", "eau de toilette", "aftershave", "shampoo", "hair conditioner", "hair dye", "hair colour", "self tan", "fake tan", "tanning lotion", "sunscreen", "sun cream", "spf", "deodorant", "toothpaste", "makeup", "make up", "face mask sheet", "sheet mask", "body scrub", "lip balm", "bath bomb"],
    exclude: ["makeup bag", "make up bag", "makeup brush", "make up brush", "makeup brushes", "makeup mirror", "make up mirror", "makeup organiser", "makeup organizer", "lotion dispenser", "lotion pump", "perfume bottle empty", "spf rating"],
  },
  {
    id: "teeth-whitening",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Teeth whitening product",
    detail: "Teeth whitening products are tightly restricted in the UK (peroxide limits; some may only be supplied through dental professionals). Check the rules before listing.",
    terms: ["teeth whitening", "tooth whitening", "whitening strips", "whitening gel", "teeth whitener"],
  },
  {
    id: "food-supplements",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Food or food supplement",
    detail: "Food and supplements involve food-business registration, labelling and allergen rules, and only authorised health claims. Check the Food Standards Agency rules and the marketplace's food policy.",
    terms: ["supplement", "supplements", "vitamin", "vitamins", "multivitamin", "capsules", "protein powder", "whey protein", "collagen powder", "probiotic", "probiotics", "gummies", "cbd", "fat burner", "diet pills", "weight loss pills", "pre workout", "creatine", "sports nutrition", "baby formula", "infant formula", "edible", "snack", "snacks", "sweets", "chocolate", "coffee beans", "ground coffee", "loose leaf tea", "tea bags", "honey", "sauce", "seasoning", "spices"],
    exclude: ["vitamin c serum", "vitamin e oil", "vitamin c cream", "pill organiser", "pill organizer", "capsule wardrobe", "coffee machine", "coffee capsules holder", "capsule holder", "capsules holder", "chocolate fountain", "chocolate mould", "chocolate mold", "honey pot", "honey dipper", "sauce pan", "saucepan", "snack box", "snack container", "snack bowl", "sweets jar", "spice rack", "spices rack", "chocolate colour", "chocolate brown", "honey colour"],
  },
  {
    id: "toys-children",
    code: "SAFETY_COMPLIANCE",
    severity: 2,
    title: "Toy or children's product",
    detail: "Products for children face stricter safety rules. If it could count as a toy, check the UK toy safety rules (UKCA/CE marking, age warnings, small parts) and keep the supplier's conformity evidence.",
    terms: ["toy", "toys", "kids", "children", "childrens", "child", "toddler", "toddlers", "for boys", "for girls", "plush", "soft toy", "teddy", "doll", "dolls", "action figure", "playset", "play set", "building blocks", "slime", "fidget"],
    exclude: ["child lock", "child safety lock", "child safety", "child proof", "childproof", "child resistant", "kids free", "toy box storage"],
  },
  {
    id: "baby-products",
    code: "SAFETY_COMPLIANCE",
    severity: 2,
    title: "Baby product",
    detail: "Baby products (feeding, teething, dummies, monitors) have specific safety standards and are frequently checked. Check the rules and the supplier's test evidence before listing.",
    terms: ["baby", "babies", "infant", "newborn", "nursery", "teether", "teething", "baby bottle", "dummy", "dummies", "pacifier", "bib", "bibs", "highchair", "high chair", "baby walker", "bouncer", "baby monitor", "sippy cup", "nappy", "nappies"],
    exclude: ["baby pink", "baby blue", "baby shower", "baby oil", "baby wipes container", "baby spinach", "baby grand"],
  },
  {
    id: "child-safety-critical",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Safety-critical child product",
    detail: "Car seats, cots, sleep products, prams and carriers must meet specific safety standards, and non-compliant copies are a known problem. Check the rules and certification carefully before listing.",
    terms: ["car seat", "booster seat", "isofix", "cot", "crib", "moses basket", "baby sleeping bag", "sleep positioner", "baby nest", "bed guard", "bed rail", "travel cot", "pram", "pushchair", "stroller", "baby carrier", "baby sling", "baby bath seat"],
    exclude: ["car seat cover", "car seat covers", "car seat organiser", "car seat organizer", "car seat gap", "car seat cushion", "car seat protector", "pram toy", "pram toys", "pram organiser", "stroller organiser", "stroller organizer"],
  },
  {
    id: "ppe-critical",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Life-critical protective equipment",
    detail: "Helmets, life jackets, respirators and fall-protection gear are regulated personal protective equipment and must be certified. Check the PPE rules and certification before listing.",
    terms: ["helmet", "bike helmet", "cycle helmet", "motorcycle helmet", "hard hat", "life jacket", "buoyancy aid", "respirator", "ffp2", "ffp3", "climbing harness", "safety harness", "fall arrest"],
    exclude: ["helmet light", "helmet camera mount", "helmet mount", "helmet holder", "helmet bag", "helmet stand"],
  },
  {
    id: "ppe",
    code: "SAFETY_COMPLIANCE",
    severity: 2,
    title: "Protective equipment (PPE)",
    detail: "Items sold as protective equipment must meet the PPE rules (UKCA/CE marking). Check the rules and avoid protection claims the supplier can't back up.",
    terms: ["safety glasses", "safety goggles", "hi vis", "high visibility", "high vis", "safety boots", "steel toe", "steel toe cap", "ear defenders", "work gloves", "cut resistant gloves", "knee pads", "elbow pads"],
  },
  {
    id: "knives-blades",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Knife or bladed item (age-restricted)",
    detail: "Knives and bladed articles are age-restricted in the UK (no sales to under-18s, with delivery checks) and the marketplace has its own knife policy. Check both before listing.",
    terms: ["knife", "knives", "machete", "axe", "hatchet", "sword", "dagger", "bayonet", "multi tool", "multitool", "pocket knife", "penknife", "box cutter", "utility knife", "craft knife", "scalpel", "cleaver", "razor blade", "razor blades", "replacement blade", "replacement blades", "snap off blade", "fixed blade", "folding blade"],
    exclude: ["knife sharpener", "knife block empty", "axe throwing target", "sword plant"],
  },
  {
    id: "weapons",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Weapon or restricted self-defence item",
    detail: "Some weapons and self-defence items are prohibited in the UK and most are banned by marketplaces. Check the rules before going any further.",
    terms: ["knuckle duster", "pepper spray", "stun gun", "taser", "flick knife", "butterfly knife", "gravity knife", "telescopic baton", "crossbow", "throwing star", "throwing knife", "bb gun", "air rifle", "air pistol", "airsoft gun"],
  },
  {
    id: "aerosol-chemical",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Aerosol, flammable or hazardous chemical",
    detail: "Aerosols, flammables and hazardous chemicals need hazard labelling, are restricted by couriers (often ground-only or not accepted) and some need licences. Check the rules for dangerous goods before listing.",
    terms: ["aerosol", "spray paint", "spray can", "lighter fluid", "butane", "propane", "gas canister", "gas cartridge", "flammable", "solvent", "acetone", "bleach", "drain cleaner", "hydrochloric acid", "sulphuric acid", "hydrogen peroxide", "pesticide", "insecticide", "weed killer", "weedkiller", "rat poison", "pool chemicals", "chlorine tablets", "caustic soda", "paint thinner", "white spirit", "lamp oil", "nitrous oxide"],
    exclude: ["bleach resistant", "non bleach", "acid free", "spray paint stencil", "spray paint stencils"],
  },
  {
    id: "fireworks",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Fireworks or pyrotechnics",
    detail: "Fireworks are restricted on most marketplaces and their storage and sale are licensed in the UK. Check the rules before listing.",
    terms: ["firework", "fireworks", "sparkler", "sparklers", "roman candle", "smoke bomb", "smoke grenade", "confetti cannon"],
  },
  {
    id: "vaping-tobacco",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Vaping or tobacco product (age-restricted)",
    detail: "Vapes, e-liquids and tobacco products are age-restricted and tightly regulated, and marketplaces restrict them. Check the rules before listing.",
    terms: ["vape", "vapes", "e cigarette", "e cig", "e liquid", "vape pen", "nicotine", "shisha", "hookah", "tobacco", "cigarette", "cigarettes"],
    exclude: ["car cigarette lighter", "cigarette lighter socket", "cigarette lighter adapter", "cigarette lighter adaptor", "cigarette lighter charger", "cigarette lighter plug", "cigarette lighter splitter"],
  },
  {
    id: "laser-pointer",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Laser pointer",
    detail: "Laser pointers are subject to UK power limits and misuse laws. Check the rules for laser products before listing.",
    terms: ["laser pointer", "laser pen", "high power laser", "green laser pointer"],
  },
  {
    id: "magnets",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Small high-powered magnets",
    detail: "Small high-powered magnets are a serious ingestion hazard for children. Check the safety rules (and toy rules if marketed for play) before listing.",
    terms: ["magnetic balls", "magnet balls", "neodymium magnet", "neodymium magnets", "magnetic beads", "buckyballs"],
  },
  {
    id: "medical-device",
    code: "SAFETY_COMPLIANCE",
    severity: 3,
    title: "Medical or diagnostic device",
    detail: "Medical devices must be registered with the MHRA and carry UKCA/CE marking, and health claims are regulated. Check the rules before listing.",
    terms: ["medical device", "blood pressure monitor", "pulse oximeter", "oximeter", "body thermometer", "forehead thermometer", "ear thermometer", "clinical thermometer", "hearing aid", "hearing aids", "tens machine", "tens unit", "contact lenses", "coloured contacts", "nebuliser", "nebulizer", "glucose monitor", "pregnancy test", "ovulation test", "covid test", "surgical"],
    exclude: ["surgical steel", "surgical stainless steel"],
  },
  {
    id: "health-claims",
    code: "SAFETY_COMPLIANCE",
    severity: 2,
    title: "Health or medical-support product",
    detail: "Supports, braces, reading glasses and first-aid products can count as medical devices, and therapeutic claims are regulated. Check the rules and avoid medical claims you can't back up.",
    terms: ["knee brace", "back brace", "wrist brace", "ankle brace", "neck brace", "posture corrector", "orthopaedic", "orthopedic", "reading glasses", "first aid kit", "support bandage", "compression bandage", "incontinence", "mobility aid", "walking aid"],
  },

  // ---- Return risk -----------------------------------------------------------
  {
    id: "apparel-sizing",
    code: "RETURN_RISK",
    severity: 2,
    title: "Clothing or footwear sizing",
    detail: "Clothing and footwear have high return rates because of size and fit. Check the supplier's size chart and returns process, and list exact measurements.",
    terms: ["dress", "jeans", "trousers", "leggings", "shirt", "t shirt", "tshirt", "blouse", "hoodie", "sweatshirt", "jumper", "cardigan", "jacket", "coat", "skirt", "shorts", "swimsuit", "swimming costume", "bikini", "bra", "lingerie", "underwear", "boxers", "briefs", "pyjamas", "onesie", "wetsuit", "trainers", "sneakers", "shoes", "boots", "sandals", "heels", "slippers", "wellies", "wellington boots", "clothing", "clothes", "footwear"],
    exclude: ["jumper cables", "jump leads", "car boot", "boot liner", "boot organiser", "boot organizer", "boot tray", "boot rack", "shoe rack", "shoes rack", "shoe storage", "shoe cabinet", "shoe horn", "coat hanger", "coat hangers", "coat hook", "coat hooks", "coat rack", "coat stand", "top coat", "base coat", "dress shirt studs", "dressing table", "jacket potato", "life jacket", "clothes airer", "clothes horse", "clothes rail", "clothes peg", "clothes pegs", "clothes hanger", "clothes hangers", "clothes iron", "clothes dryer", "clothes brush", "clothes storage", "clothes rack", "shorts circuit", "short circuit", "boxers punch", "boxer bag"],
  },
  {
    id: "fragile-electronics",
    code: "RETURN_RISK",
    severity: 1,
    title: "Fragile electronics",
    detail: "Screens and delicate electronics see more dead-on-arrival and 'not as described' returns. Check the supplier's returns and warranty process before listing.",
    terms: ["laptop", "android tablet", "kids tablet", "drawing tablet", "monitor screen", "computer monitor", "gaming monitor", "television", "smart tv", "camera", "dash cam", "dashcam", "drone", "smartwatch", "smart watch", "e reader", "ereader"],
    exclude: ["camera lens cap", "camera strap", "camera bag", "camera mount", "camera tripod", "dummy camera", "fake camera"],
  },
  {
    id: "fit-compatibility",
    code: "RETURN_RISK",
    severity: 1,
    title: "Fit or compatibility matters",
    detail: "Buyers return items that don't fit their model or device. List exact compatible models and measurements, and check the supplier's returns process.",
    terms: ["compatible with", "replacement for", "for use with", "works with", "fits most", "phone case", "screen protector", "ink cartridge", "ink cartridges", "toner cartridge", "spare part", "replacement part", "replacement filter", "replacement head", "replacement heads"],
  },

  // ---- Difficult shipping (keyword) --------------------------------------------
  {
    id: "fragile-glass",
    code: "DIFFICULT_SHIPPING",
    severity: 1,
    title: "Fragile glass or ceramic",
    detail: "Glass and ceramic items break in transit. Check the supplier's packaging and who pays for breakages.",
    plural: false,
    terms: ["glass", "glassware", "wine glasses", "drinking glasses", "glass jar", "glass jars", "glass bottle", "glass bottles", "glass vase", "glass bowl", "ceramic", "ceramics", "porcelain", "stoneware", "earthenware", "terracotta", "crystal", "mirror", "mirrors"],
    exclude: ["glass cleaner", "fibre glass", "fiberglass", "glass effect", "tempered glass screen protector", "liquid crystal", "crystal clear", "crystal display", "mirror finish", "mirror effect", "ceramic coating", "ceramic plates", "ceramic heater", "ceramic tourmaline", "ceramic blade", "magnifying glass", "rear view mirror", "wing mirror cover", "mirror quality"],
  },
  {
    id: "liquids",
    code: "DIFFICULT_SHIPPING",
    severity: 1,
    title: "Liquid product",
    detail: "Liquids can leak in transit and some couriers restrict them. Check the supplier's packaging and courier rules.",
    terms: ["liquid", "liquids", "essential oil", "essential oils", "perfume", "eau de parfum", "eau de toilette", "shampoo", "hair conditioner", "body wash", "shower gel", "lotion", "serum", "paint", "ink", "glue", "hand sanitiser", "hand sanitizer", "detergent", "cleaning spray", "e liquid", "syrup", "sauce"],
    exclude: ["liquid crystal", "paint brush", "paint brushes", "paint roller", "paint tray", "paint by numbers frame", "ink cartridge empty", "glue gun", "glue sticks", "glue stick", "lotion dispenser", "lotion pump", "liquid cooling"],
  },
];

const COMPILED = FAMILIES.map(compile);

/** Explicit lithium wording (as opposed to an inferred rechargeable battery). */
const LITHIUM_EXPLICIT = compile({
  id: "lithium-battery",
  code: "SAFETY_COMPLIANCE",
  severity: 2,
  title: "",
  detail: "",
  terms: ["lithium", "lithium ion", "lithium polymer", "li ion", "li po", "lipo", "18650", "power bank", "powerbank", "battery pack", "spare battery", "replacement battery"],
  exclude: ["battery pack holder", "battery pack cover"],
});
const LOOSE_BATTERY = compile({ id: "loose-battery", code: "DIFFICULT_SHIPPING", severity: 2, title: "", detail: "", terms: ["power bank", "powerbank", "battery pack", "spare battery", "replacement battery", "18650"] });
const RECHARGEABLE = compile({ id: "rechargeable", code: "SAFETY_COMPLIANCE", severity: 1, title: "", detail: "", terms: ["rechargeable", "usb rechargeable", "built in battery", "built-in battery"] });
const MAH = /(?:^| )(\d+(?:\.\d+)?) ?mah(?= |$)/;

// ---------------------------------------------------------------------------
// IP / VeRO
// ---------------------------------------------------------------------------

/**
 * Brands and franchises widely reported to enforce IP strictly on marketplaces.
 * Reference copy of the list in src/lib/domain/scoring.ts (kept in sync by hand) plus
 * licensed characters. HEURISTIC — not legal advice and not exhaustive.
 */
export const STRICT_IP_BRANDS: readonly string[] = [
  "apple", "samsung", "sony", "nike", "adidas", "disney", "marvel", "lego", "dyson", "bose", "beats", "gucci",
  "louis vuitton", "chanel", "rolex", "pokemon", "nintendo", "playstation", "xbox", "microsoft", "canon",
  "nikon", "gopro", "fitbit", "garmin", "philips", "oral-b", "braun", "ghd", "nespresso", "stanley", "yeti",
  "the north face", "ugg", "ray-ban", "oakley", "michael kors", "pandora", "swarovski", "barbie", "mattel",
  "hasbro", "peppa pig", "paw patrol", "harry potter", "star wars", "otterbox", "anker", "jbl", "logitech",
  // licensed characters / franchises
  "minecraft", "fortnite", "hello kitty", "spiderman", "spider-man", "batman", "super mario", "bluey", "pikachu", "frozen elsa",
];

/** Everyday words that are only treated as a brand when the product's brand field says so. */
const AMBIGUOUS_IP_WORDS = new Set(["apple", "stanley", "yeti", "beats", "pandora", "canon", "braun", "frozen elsa"]);

const IP_TERMS = STRICT_IP_BRANDS.map((b) => ({ brand: b, n: norm(b) })).filter((b) => b.n);

const COUNTERFEIT = compile({
  id: "counterfeit-wording",
  code: "IP_VERO",
  severity: 3,
  title: "",
  detail: "",
  plural: false,
  terms: ["replica", "replicas", "inspired by", "dupe", "dupes", "knock off", "knockoff", "knock offs", "aaa quality", "aaa grade", "mirror quality", "designer inspired", "fake designer", "unbranded copy", "copy of", "lookalike", "look alike", "1 1 copy", "1 1 replica", "1 1 quality"],
});

function ipBrandOf(brand: string | null): string | null {
  const b = normalizeBrand(brand);
  if (!b) return null;
  const hit = IP_TERMS.find((t) => b === t.n || b.startsWith(`${t.n} `) || b === t.brand);
  return hit ? hit.brand : null;
}

function detectIp(facts: ProductRiskInput["facts"], fields: Field[]): ProductRiskFinding[] {
  const out: ProductRiskFinding[] = [];
  const brandHit = ipBrandOf(facts.brand);
  const generic = isGenericBrand(facts.brand);
  if (brandHit) {
    out.push({
      code: "IP_VERO",
      severity: 3,
      title: "Brand known for strict IP enforcement",
      detail: `${facts.brand} is on Arbitra's list of brands widely reported to enforce IP strictly on marketplaces (VeRO takedowns, counterfeit checks). Check you're allowed to resell it and that the supplier's stock is genuine before listing.`,
      evidence: [`Brand field “${facts.brand}”`],
      trigger: "ip-brand",
    });
  }

  const textFields = fields.filter((f) => f.label === "Title" || f.label === "Feature");
  const mentions: string[] = [];
  const compat: string[] = [];
  const styled: string[] = [];
  for (const t of IP_TERMS) {
    if (brandHit && t.brand === brandHit) continue;
    if (AMBIGUOUS_IP_WORDS.has(t.brand)) continue;
    const e = escapeRe(t.n);
    const any = new RegExp(`(^| )${e}(?= |$)`);
    const compatRe = new RegExp(`(^| )(compatible with|for use with|works with|fits|replacement for|for)( the)? ${e}(?= |$)`);
    const styleRe = new RegExp(`(^| )${e} (style|type|look|alike|inspired)(?= |$)`);
    for (const f of textFields) {
      if (!any.test(f.text)) continue;
      if (styleRe.test(f.text)) styled.push(`${f.label} mentions “${t.n}” as a style/lookalike`);
      else if (compatRe.test(f.text)) compat.push(`${f.label} mentions “${t.n}” for compatibility`);
      else mentions.push(`${f.label} mentions “${t.n}”`);
    }
  }

  const counterfeit = scanFamily(COUNTERFEIT, textFields);
  if (counterfeit.length || styled.length) {
    out.push({
      code: "IP_VERO",
      severity: 3,
      title: "Counterfeit-risk wording",
      detail: "Words like “replica”, “dupe” or “inspired by” (or a protected brand used as a style) are typical of counterfeit listings and are removed by marketplaces. Check the item is genuine and avoid this wording.",
      evidence: [...counterfeit, ...styled],
      trigger: "counterfeit-wording",
    });
  }
  if (mentions.length) {
    out.push({
      code: "IP_VERO",
      severity: generic ? 3 : 2,
      title: generic ? "Unbranded item naming a protected brand" : "Mentions a protected brand or character",
      detail: generic
        ? "An unbranded product that names a strictly protected brand or character is a strong counterfeit/unlicensed signal. Check it is officially licensed before listing."
        : "The listing text names a brand or character known for strict IP enforcement. Check the product is officially licensed and that you may use the name.",
      evidence: mentions,
      trigger: "ip-mention",
    });
  }
  if (compat.length) {
    out.push({
      code: "IP_VERO",
      severity: 1,
      title: "Names a protected brand for compatibility",
      detail: "Using another brand's name to describe compatibility is common but sensitive. Check the marketplace's rules on brand names and keep the wording factual (“compatible with…”).",
      evidence: compat,
      trigger: "ip-compat",
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Weight / dimension specs (only when the specs say so)
// ---------------------------------------------------------------------------

const WEIGHT_KEY = /(^|\s)(item |product |package |net |gross |shipping )?weight(\s|$|\()/i;
const DIMENSION_KEY = /^(item |product |package |packed |assembled |overall )?(dimensions?|height|width|depth|length)(\s*\(.*\))?$/i;
const FLEXIBLE = compile({
  id: "flexible",
  code: "DIFFICULT_SHIPPING",
  severity: 1,
  title: "",
  detail: "",
  terms: ["strip", "strip lights", "cable", "lead", "cord", "rope", "hose", "hosepipe", "tape", "ribbon", "roll", "chain", "string lights", "fairy lights", "garland", "inflatable", "blow up", "foldable", "folding", "collapsible", "pop up", "rolled", "fabric", "curtain", "curtains", "rug", "blanket", "throw", "towel", "towels", "sheet", "duvet", "flag", "banner", "hammock"],
});

/** Parse a weight like "12.5 kg", "800 g", "3 lbs" into kg (null when no unit is given — never guessed). */
export function parseWeightKg(value: string): number | null {
  const m = value
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1.$2")
    .match(/(\d+(?:\.\d+)?)\s*(kilograms?|kgs?|grams?|g|pounds?|lbs?|ounces?|oz)\b/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const u = m[2];
  if (u.startsWith("k")) return n;
  if (u.startsWith("g")) return n / 1000;
  if (u.startsWith("p") || u.startsWith("l")) return n * 0.453592;
  return n * 0.0283495;
}

const UNIT_CM: Array<[RegExp, number]> = [
  [/^(mm|millimet(re|er)s?)$/, 0.1],
  [/^(cm|centimet(re|er)s?)$/, 1],
  [/^(m|met(re|er)s?)$/, 100],
  [/^(in|inch|inches|")$/, 2.54],
  [/^(ft|foot|feet|')$/, 30.48],
];

/** Longest side in cm from "70 x 130 cm", "80 cm", "5 ft", "12.5 inch" (null without a unit). */
export function parseLongestSideCm(value: string): number | null {
  const v = value.toLowerCase().replace(/(\d),(\d)/g, "$1.$2");
  const unitMatch = [...v.matchAll(/(\d+(?:\.\d+)?)\s*(mm|millimet(?:re|er)s?|cm|centimet(?:re|er)s?|met(?:re|er)s?|m|inches|inch|in|"|ft|foot|feet|')(?![a-z])/g)];
  if (!unitMatch.length) return null;
  const unit = unitMatch[unitMatch.length - 1][2];
  const factor = UNIT_CM.find(([re]) => re.test(unit))?.[1];
  if (!factor) return null;
  const numbers = [...v.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter((n) => Number.isFinite(n) && n > 0);
  if (!numbers.length) return null;
  return Math.max(...numbers) * factor;
}

function detectShippingSpecs(facts: ProductRiskInput["facts"], fields: Field[]): ProductRiskFinding[] {
  const out: ProductRiskFinding[] = [];
  let heaviest: { kg: number; ev: string } | null = null;
  let longest: { cm: number; ev: string } | null = null;
  const titleField = fields.filter((f) => f.label === "Title");
  const flexible = scanFamily(FLEXIBLE, titleField).length > 0;
  for (const [k, v] of Object.entries(facts.specs ?? {})) {
    if (typeof v !== "string") continue;
    const key = k.trim();
    if (WEIGHT_KEY.test(key)) {
      const kg = parseWeightKg(v);
      if (kg !== null && (!heaviest || kg > heaviest.kg)) heaviest = { kg, ev: `Spec “${short(`${key}: ${v}`)}”` };
    } else if (DIMENSION_KEY.test(key)) {
      if (/length/i.test(key) && flexible) continue; // strip lights, cables… are rolled for shipping
      const cm = parseLongestSideCm(v);
      if (cm !== null && (!longest || cm > longest.cm)) longest = { cm, ev: `Spec “${short(`${key}: ${v}`)}”` };
    }
  }
  if (heaviest && heaviest.kg >= 5) {
    const sev: RiskSeverity = heaviest.kg >= 30 ? 3 : heaviest.kg >= 15 ? 2 : 1;
    out.push({
      code: "DIFFICULT_SHIPPING",
      severity: sev,
      title: sev === 3 ? "Very heavy item" : "Heavy item",
      detail: `The specifications give a weight of about ${Math.round(heaviest.kg * 10) / 10} kg. Heavy parcels cost more to send and return${sev >= 2 ? " and can exceed standard courier limits" : ""} — check delivery and return costs.`,
      evidence: [heaviest.ev],
      trigger: "heavy",
    });
  }
  if (longest && longest.cm >= 100 && !flexible) {
    const sev: RiskSeverity = longest.cm >= 150 ? 2 : 1;
    out.push({
      code: "DIFFICULT_SHIPPING",
      severity: sev,
      title: "Bulky item",
      detail: `The specifications give a dimension of about ${Math.round(longest.cm)} cm. Long or bulky parcels cost more and some couriers won't take them — check the packed size and delivery costs.`,
      evidence: [longest.ev],
      trigger: "bulky",
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Batteries
// ---------------------------------------------------------------------------

function detectBatteries(fields: Field[]): ProductRiskFinding[] {
  const out: ProductRiskFinding[] = [];
  const explicit = scanFamily(LITHIUM_EXPLICIT, fields);
  const loose = scanFamily(LOOSE_BATTERY, fields);
  let inferred: string[] = [];
  if (!explicit.length) {
    const rech = scanFamily(RECHARGEABLE, fields);
    const mah = fields.map((f) => ({ f, m: f.text.match(MAH) })).find((x) => x.m);
    if (rech.length && mah?.m) inferred = [...rech, mah.f.label === "Spec" ? `Spec “${short(mah.f.raw)}”` : `${mah.f.label} mentions “${mah.m[1]}mAh”`];
  }
  if (explicit.length) {
    out.push({
      code: "SAFETY_COMPLIANCE",
      severity: 2,
      title: "Lithium battery",
      detail: "Lithium batteries are a fire risk and carry battery and safety obligations. Check the rules for lithium batteries and that the supplier provides safety documentation.",
      evidence: explicit,
      trigger: "lithium-battery",
    });
  } else if (inferred.length) {
    out.push({
      code: "SAFETY_COMPLIANCE",
      severity: 1,
      title: "Rechargeable battery (probably lithium-ion)",
      detail: "A rechargeable battery rated in mAh is usually lithium-ion. Check the rules for products containing lithium batteries and the supplier's safety documentation.",
      evidence: inferred,
      trigger: "lithium-battery",
    });
  }
  if (explicit.length || inferred.length) {
    const isLoose = loose.length > 0;
    out.push({
      code: "DIFFICULT_SHIPPING",
      severity: isLoose ? 2 : 1,
      title: isLoose ? "Lithium battery shipped on its own" : "Contains a lithium battery",
      detail: isLoose
        ? "Power banks and spare lithium batteries face stricter courier rules than batteries fitted in equipment (often UK-only, ground-only). Check the supplier's carrier can send them."
        : "Couriers have rules for lithium batteries even when fitted in the product, and international shipping is restricted. Check the supplier's carrier and packaging.",
      evidence: isLoose ? loose : explicit.length ? explicit : inferred,
      trigger: "lithium-battery",
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Low differentiation
// ---------------------------------------------------------------------------

/** Share of key title terms two titles have in common (Jaccard on significant tokens, brands removed). */
export function titleSimilarity(a: string, b: string, ignore: string[] = []): number {
  const ta = new Set(significantTokens(a, ignore));
  const tb = new Set(significantTokens(b, ignore));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  ta.forEach((t) => {
    if (tb.has(t)) inter++;
  });
  return inter / (ta.size + tb.size - inter);
}

/** Near-identical threshold for title similarity. */
export const NEAR_IDENTICAL_SIMILARITY = 0.5;

const brandTokens = (brand: string | null) => (normalizeBrand(brand) ?? "").split(" ").filter(Boolean);

function detectLowDifferentiation(facts: ProductRiskInput["facts"], market: ProductRiskInput["market"]): ProductRiskFinding[] {
  const listings = market?.listings ?? [];
  if (!listings.length || !facts.title?.trim()) return [];
  const generic = isGenericBrand(facts.brand) || /(^| )(unbranded|generic|no brand)( |$)/.test(norm(facts.title));
  const ownBrand = normalizeBrand(facts.brand);
  const lookalikes: Array<{ shared: string[] }> = [];
  const own = new Set(significantTokens(facts.title, brandTokens(facts.brand)));
  for (const l of listings) {
    if (typeof l.title !== "string" || !l.title.trim()) continue;
    const lb = normalizeBrand(l.brand);
    const sameBrand = !!ownBrand && !!lb && (lb === ownBrand || lb.startsWith(`${ownBrand} `) || ownBrand.startsWith(`${lb} `));
    if (!generic && sameBrand) continue;
    // a listing whose title names our own brand is (a reseller of) the same product, not a lookalike
    if (!generic && ownBrand && new RegExp(`(^| )${escapeRe(ownBrand)}( |$)`).test(norm(l.title))) continue;
    const ignore = [...brandTokens(facts.brand), ...brandTokens(l.brand)];
    const sim = titleSimilarity(facts.title, l.title, ignore);
    if (sim >= NEAR_IDENTICAL_SIMILARITY) {
      const theirs = new Set(significantTokens(l.title, ignore));
      lookalikes.push({ shared: [...own].filter((t) => theirs.has(t)) });
    }
  }
  const n = lookalikes.length;
  if (n < 3) return [];
  const freq = new Map<string, number>();
  lookalikes.forEach((l) => l.shared.forEach((t) => freq.set(t, (freq.get(t) ?? 0) + 1)));
  const common = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([t]) => t);
  const evidence = [
    `${n} of ${listings.length} matched/similar listings share at least ${Math.round(NEAR_IDENTICAL_SIMILARITY * 100)}% of the title's key terms`,
    ...(common.length ? [`Most shared terms: ${common.join(", ")}`] : []),
  ];
  if (generic) {
    const sev: RiskSeverity = n >= 8 ? 2 : 1;
    return [
      {
        code: "LOW_DIFFERENTIATION",
        severity: sev,
        title: "Generic product with near-identical listings",
        detail: `An unbranded product with ${n} near-identical listings — buyers can only compare on price and delivery. Check what would make your listing different (bundle, faster dispatch, better photos).`,
        evidence,
        trigger: "low-differentiation",
      },
    ];
  }
  return [
    {
      code: "LOW_DIFFERENTIATION",
      severity: 1,
      title: "Near-identical alternatives from other brands",
      detail: `${n} listings from other or no brands look almost the same — possibly the same white-label item. Buyers may compare on price, so check how this brand stands out.`,
      evidence,
      trigger: "low-differentiation",
    },
  ];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const CODE_ORDER: ProductRiskCode[] = ["IP_VERO", "SAFETY_COMPLIANCE", "RETURN_RISK", "DIFFICULT_SHIPPING", "LOW_DIFFERENTIATION"];

/** Detect product-level risks. Deterministic; sorted by severity (desc), then code. */
export function detectProductRisks(input: ProductRiskInput): ProductRiskFinding[] {
  const facts = input.facts;
  if (!facts || typeof facts.title !== "string") return [];
  const fields = fieldsOf(facts);
  const out: ProductRiskFinding[] = [];

  for (const f of COMPILED) {
    const evidence = scanFamily(f, fields);
    if (evidence.length) out.push({ code: f.code, severity: f.severity, title: f.title, detail: f.detail, evidence, trigger: f.id });
  }
  // A mains heating appliance already covers the general mains finding.
  const finalList = out.some((f) => f.trigger === "mains-heating") ? out.filter((f) => f.trigger !== "mains-electrical") : out;
  // Baby product wording inside a safety-critical child product finding is the same evidence.
  const deduped = finalList.some((f) => f.trigger === "child-safety-critical") ? finalList.filter((f) => f.trigger !== "baby-products") : finalList;

  deduped.push(...detectBatteries(fields));
  deduped.push(...detectIp(facts, fields));
  deduped.push(...detectShippingSpecs(facts, fields));
  // Aerosols / flammables are also a shipping problem — same evidence, so the same trigger.
  const chem = deduped.find((f) => f.trigger === "aerosol-chemical");
  if (chem) {
    deduped.push({
      code: "DIFFICULT_SHIPPING",
      severity: 2,
      title: "Dangerous goods for couriers",
      detail: "Aerosols and flammable or corrosive chemicals are restricted or refused by many couriers. Check the supplier's carrier can legally send them.",
      evidence: chem.evidence,
      trigger: "aerosol-chemical",
    });
  }
  deduped.push(...detectLowDifferentiation(facts, input.market));

  return deduped.sort((a, b) => b.severity - a.severity || CODE_ORDER.indexOf(a.code) - CODE_ORDER.indexOf(b.code) || a.trigger.localeCompare(b.trigger));
}

/** Product risks for a stored analysis (facts + its matched competitor/similar listings). */
export function productRisksFromAnalysis(result: AnalysisResult): ProductRiskFinding[] {
  const facts = factsFromAnalysis(result);
  const listings: MarketListingTitle[] = (result.listings ?? [])
    .filter((l) => l.role === "competitor" || l.role === "similar")
    .map((l) => ({ title: l.listing.title, brand: l.listing.brand, role: l.role as "competitor" | "similar" }));
  return detectProductRisks({ facts, market: { listings } });
}

/** Highest severity among findings (0 when none). */
export function maxRiskSeverity(findings: ProductRiskFinding[]): 0 | RiskSeverity {
  return findings.reduce<0 | RiskSeverity>((m, f) => (f.severity > m ? f.severity : m), 0);
}
