import { describe, expect, it } from "vitest";
import {
  timingCall,
  CLOSING_SOON_DAYS,
  LISTING_LEAD_DAYS,
  SEASONAL_EVENT_IDS,
  SEASONAL_VIEWS,
  blackFriday,
  compareByUrgency,
  cyberMonday,
  easterSunday,
  evaluateSeasonalWindow,
  fathersDayUK,
  motheringSunday,
  parseSeasonalView,
  productSeasonality,
  seasonalRelevance,
  seasonalWindows,
  timingScore,
  ukSeasonalCalendar,
  windowClosingWithin,
  windowOpenedBetween,
  type LateEntryRisk,
  type SeasonalCalendarEntry,
  type SeasonalWindow,
} from "@/lib/intelligence/seasonal";
import { CONFIDENCE_ORDER } from "@/lib/intelligence/core";
import { demoAnalysis } from "../helpers/analysis-fixture";

/** Midday UTC so the UTC calendar day is unambiguous. */
const at = (isoDate: string) => new Date(`${isoDate}T12:00:00Z`);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const RISK_ORDER: LateEntryRisk[] = ["LOW", "MEDIUM", "HIGH", "TOO_LATE"];

function entry(year: number, id: string): SeasonalCalendarEntry {
  const e = ukSeasonalCalendar(year).find((x) => x.eventId === id);
  if (!e) throw new Error(`no ${id} in ${year}`);
  return e;
}

function windowOn(day: string, id: string, year = Number(day.slice(0, 4))): SeasonalWindow {
  const w = evaluateSeasonalWindow(entry(year, id), at(day));
  if (!w) throw new Error(`could not evaluate ${id} on ${day}`);
  return w;
}

const ids = (ws: SeasonalWindow[]) => ws.map((w) => w.eventId);
const find = (ws: SeasonalWindow[], id: string) => ws.find((w) => w.eventId === id);

/** Every number must be finite and every string free of rendering accidents. */
function assertClean(value: unknown, path = "root"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} = ${value}`).toBe(true);
  } else if (typeof value === "string") {
    expect(value, path).not.toMatch(/NaN|undefined|Infinity|Invalid Date|\[object Object\]/);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => assertClean(v, `${path}[${i}]`));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) assertClean(v, `${path}.${k}`);
  }
}

describe("UK calendar date rules", () => {
  it("computes Easter with the anonymous Gregorian computus", () => {
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2028)).toBe("2028-04-16");
    // well-known extra dates, including very early and very late Easters
    expect(easterSunday(2008)).toBe("2008-03-23");
    expect(easterSunday(2011)).toBe("2011-04-24");
    expect(easterSunday(2019)).toBe("2019-04-21");
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2038)).toBe("2038-04-25");
  });

  it("always puts Easter on a Sunday between 22 March and 25 April", () => {
    for (let y = 1990; y <= 2100; y++) {
      const e = easterSunday(y);
      expect(new Date(`${e}T00:00:00Z`).getUTCDay()).toBe(0);
      expect(e.slice(5) >= "03-22" && e.slice(5) <= "04-25").toBe(true);
    }
  });

  it("computes UK Mother's Day as Mothering Sunday (Easter − 21 days)", () => {
    expect(motheringSunday(2026)).toBe("2026-03-15");
    expect(motheringSunday(2027)).toBe("2027-03-07");
    expect(entry(2026, "mothers-day").peak).toBe("2026-03-15");
    expect(entry(2027, "mothers-day").peak).toBe("2027-03-07");
  });

  it("computes UK Father's Day as the third Sunday of June", () => {
    expect(fathersDayUK(2026)).toBe("2026-06-21");
    expect(fathersDayUK(2027)).toBe("2027-06-20");
    for (let y = 2020; y <= 2040; y++) {
      const d = fathersDayUK(y);
      expect(new Date(`${d}T00:00:00Z`).getUTCDay()).toBe(0);
      expect(Number(d.slice(8))).toBeGreaterThanOrEqual(15);
      expect(Number(d.slice(8))).toBeLessThanOrEqual(21);
    }
    expect(entry(2026, "fathers-day").peak).toBe("2026-06-21");
  });

  it("computes Black Friday (Friday after the 4th Thursday of November) and Cyber Monday", () => {
    expect(blackFriday(2026)).toBe("2026-11-27");
    expect(blackFriday(2027)).toBe("2027-11-26");
    expect(cyberMonday(2026)).toBe("2026-11-30");
    for (let y = 2020; y <= 2040; y++) {
      const bf = blackFriday(y);
      expect(new Date(`${bf}T00:00:00Z`).getUTCDay()).toBe(5);
      expect(Number(bf.slice(8))).toBeGreaterThanOrEqual(23);
      expect(Number(bf.slice(8))).toBeLessThanOrEqual(29);
      expect(new Date(`${cyberMonday(y)}T00:00:00Z`).getUTCDay()).toBe(1);
    }
    const e = entry(2026, "black-friday");
    expect(e.peak).toBe("2026-11-27");
    expect(e.sellingEnd).toBe("2026-11-30");
  });
});

describe("ukSeasonalCalendar", () => {
  it("contains every event once per year, with ISO dates and a research window before the selling window", () => {
    for (let y = 2020; y <= 2040; y++) {
      const cal = ukSeasonalCalendar(y);
      expect(cal.map((e) => e.eventId).sort()).toEqual([...SEASONAL_EVENT_IDS].sort());
      for (const e of cal) {
        for (const d of [e.researchStart, e.sellingStart, e.peak, e.sellingEnd]) expect(d).toMatch(ISO);
        expect(e.researchStart < e.sellingStart, `${y} ${e.eventId}`).toBe(true);
        expect(e.sellingStart < e.sellingEnd, `${y} ${e.eventId}`).toBe(true);
        expect(e.peak >= e.sellingStart, `${y} ${e.eventId}`).toBe(true);
        expect(Number(e.peak.slice(0, 4))).toBe(y); // instances are keyed by the year of their peak
        expect(e.keywords.length).toBeGreaterThan(0);
        expect(e.buyerNote.length).toBeGreaterThan(20);
      }
    }
  });

  it("is sorted by peak and deterministic", () => {
    const a = ukSeasonalCalendar(2026);
    expect(a.map((e) => e.peak)).toEqual([...a.map((e) => e.peak)].sort());
    expect(ukSeasonalCalendar(2026)).toEqual(a);
  });

  it("keeps buyer notes qualitative — no demand numbers", () => {
    for (const e of ukSeasonalCalendar(2026)) {
      expect(e.buyerNote).not.toMatch(/%|£|\$|\d+\s*(units|sales|sold|searches|orders|buyers|shoppers|x\b)/i);
      expect(e.buyerNote).not.toMatch(/\d{2,}(?!\s*(January|February|March|April|May|June|July|August|September|October|November|December))/);
    }
  });

  it("uses calendar certainty for confidence: fixed VERY_HIGH, computed HIGH, seasons MEDIUM", () => {
    const cal = ukSeasonalCalendar(2026);
    const level = (id: string) => cal.find((e) => e.eventId === id)?.confidence.level;
    for (const id of ["halloween", "bonfire-night", "christmas", "valentines", "boxing-day", "new-year"]) expect(level(id)).toBe("VERY_HIGH");
    for (const id of ["easter", "mothers-day", "fathers-day", "black-friday"]) expect(level(id)).toBe("HIGH");
    for (const e of cal.filter((x) => x.kind === "season")) expect(e.confidence.level).toBe("MEDIUM");
    for (const e of cal) expect(e.confidence.reasons.length).toBeGreaterThan(0);
  });

  it("starts research with realistic lead times (Christmas early October, Halloween early–mid September)", () => {
    const xmas = entry(2026, "christmas");
    expect(xmas.researchStart).toBe("2026-10-01");
    expect(xmas.peak).toBe("2026-12-25");
    expect(xmas.sellingEnd).toBe("2026-12-20"); // last UK standard-post dates
    const hw = entry(2026, "halloween");
    expect(hw.researchStart >= "2026-09-01" && hw.researchStart <= "2026-09-15").toBe(true);
    expect(hw.peak).toBe("2026-10-31");
  });

  it("handles seasons and sales that span the year boundary", () => {
    const winter = entry(2027, "winter");
    expect(winter.sellingStart).toBe("2026-12-01");
    expect(winter.sellingEnd).toBe("2027-02-28");
    expect(entry(2028, "winter").sellingEnd).toBe("2028-02-29"); // leap year
    const sales = entry(2026, "boxing-day");
    expect(sales.peak).toBe("2026-12-26");
    expect(sales.sellingEnd).toBe("2027-01-31");
    const ny = entry(2027, "new-year");
    expect(ny.peak).toBe("2027-01-01");
    expect(ny.sellingStart).toBe("2026-12-26");
    expect(ny.researchStart.startsWith("2026-11")).toBe(true);
  });

  it("rejects unsupported years instead of producing nonsense", () => {
    expect(ukSeasonalCalendar(Number.NaN)).toEqual([]);
    expect(ukSeasonalCalendar(2026.5)).toEqual([]);
    expect(ukSeasonalCalendar(1000)).toEqual([]);
  });
});

describe("seasonalWindows", () => {
  it("NOW on 2026-10-04 includes Halloween (selling), Christmas and Black Friday research, and Bonfire Night", () => {
    const now = seasonalWindows(at("2026-10-04"), "NOW");
    expect(find(now, "halloween")?.phase).toBe("selling");
    expect(find(now, "christmas")?.phase).toBe("research");
    expect(find(now, "black-friday")?.phase).toBe("research");
    expect(find(now, "bonfire-night")?.phase).toBe("research");
    for (const off of ["summer", "freshers", "back-to-school", "valentines", "winter", "easter"]) expect(ids(now)).not.toContain(off);
    for (const w of now) expect(["research", "selling", "closing", "closed"]).toContain(w.phase);
  });

  it("computes day counts and phases consistently", () => {
    const hw = find(seasonalWindows(at("2026-10-04"), "NOW"), "halloween")!;
    expect(hw.daysUntilPeak).toBe(27);
    expect(hw.daysRemaining).toBe(25); // order-by date 29 Oct
    expect(hw.daysUntilResearch).toBeLessThan(0);
    expect(hw.daysUntilSellingStart).toBeLessThan(0);
    expect(hw.reasons.length).toBeGreaterThan(0);
    expect(hw.confidence.level).toBe("VERY_HIGH");
    expect(hw.lateEntryRisk).toBe("MEDIUM");
  });

  it("NEXT_30/60/90 are nested supersets of NOW and add windows whose research opens within the horizon", () => {
    const d = at("2026-10-04");
    const now = ids(seasonalWindows(d, "NOW"));
    const n30 = ids(seasonalWindows(d, "NEXT_30"));
    const n60 = ids(seasonalWindows(d, "NEXT_60"));
    const n90 = ids(seasonalWindows(d, "NEXT_90"));
    for (const id of now) expect(n30).toContain(id);
    for (const id of n30) expect(n60).toContain(id);
    for (const id of n60) expect(n90).toContain(id);
    expect(n30).toContain("winter"); // research opens 15 Oct
    expect(find(seasonalWindows(d, "NEXT_30"), "winter")?.phase).toBe("upcoming");
    expect(n60).toContain("new-year"); // research opens 15 Nov
    expect(n90).toContain("boxing-day"); // research opens 1 Dec
    expect(n90).not.toContain("summer");
    expect(new Set(n90).size).toBe(n90.length); // one instance per event
  });

  it("sorts by urgency: actionable first, upcoming next, too-late and closed last", () => {
    for (const day of ["2026-10-04", "2026-12-23", "2026-12-28", "2027-03-01", "2027-06-10"]) {
      const ws = seasonalWindows(at(day), "NEXT_90");
      for (let i = 1; i < ws.length; i++) expect(compareByUrgency(ws[i - 1], ws[i]), `${day}`).toBeLessThanOrEqual(0);
      const rank = (w: SeasonalWindow) => (w.phase === "closed" ? 3 : w.lateEntryRisk === "TOO_LATE" ? 2 : w.phase === "upcoming" ? 1 : 0);
      for (let i = 1; i < ws.length; i++) expect(rank(ws[i - 1])).toBeLessThanOrEqual(rank(ws[i]));
    }
    const first = seasonalWindows(at("2026-10-04"), "NOW")[0];
    expect(["bonfire-night", "halloween"]).toContain(first.eventId);
  });

  it("handles the year boundary from 2026-12-28 (New Year, January sales, winter; Valentine's ahead)", () => {
    const d = at("2026-12-28");
    const now = seasonalWindows(d, "NOW");
    expect(find(now, "new-year")?.peak).toBe("2027-01-01");
    expect(find(now, "new-year")?.phase).toBe("selling");
    expect(find(now, "boxing-day")?.peak).toBe("2026-12-26");
    expect(find(now, "boxing-day")?.phase).toBe("selling");
    expect(find(now, "winter")?.peak).toBe("2027-01-15");
    expect(find(now, "winter")?.phase).toBe("selling");
    expect(ids(now)).not.toContain("christmas");
    const val = find(seasonalWindows(d, "NEXT_30"), "valentines");
    expect(val?.peak).toBe("2027-02-14");
    expect(val?.phase).toBe("upcoming");
    expect(val?.daysUntilResearch).toBe(5);
    expect(val?.daysUntilPeak).toBe(48);
    expect(ids(seasonalWindows(d, "NEXT_90"))).toEqual(expect.arrayContaining(["mothers-day", "easter", "spring-garden"]));
  });

  it("shows Christmas as too late on 2026-12-23 (order-by date passed, peak still ahead)", () => {
    const xmas = find(seasonalWindows(at("2026-12-23"), "NOW"), "christmas");
    expect(xmas).toBeDefined();
    expect(xmas?.phase).toBe("closed");
    expect(xmas?.lateEntryRisk).toBe("TOO_LATE");
    expect(xmas?.daysRemaining).toBe(0);
    expect(xmas?.daysUntilPeak).toBe(2);
    // it sorts after every actionable window
    const ws = seasonalWindows(at("2026-12-23"), "NOW");
    expect(ws[ws.length - 1].eventId).toBe("christmas");
    // and drops out once the day itself has passed
    expect(ids(seasonalWindows(at("2026-12-26"), "NOW"))).not.toContain("christmas");
  });

  it("marks Christmas as closing and too late in mid-December", () => {
    const xmas = find(seasonalWindows(at("2026-12-15"), "NOW"), "christmas");
    expect(xmas?.phase).toBe("closing");
    expect(xmas?.lateEntryRisk).toBe("TOO_LATE");
    expect(xmas?.daysRemaining).toBe(5);
  });

  it("returns nothing for an invalid date", () => {
    expect(seasonalWindows(new Date("not a date"), "NOW")).toEqual([]);
    expect(productSeasonality({ title: "Pumpkin carving kit" }, new Date("nope"))).toEqual([]);
  });
});

describe("late-entry risk", () => {
  it("progresses LOW → MEDIUM → HIGH → TOO_LATE for Halloween 2026", () => {
    expect(windowOn("2026-08-20", "halloween").phase).toBe("upcoming");
    expect(windowOn("2026-08-20", "halloween").lateEntryRisk).toBe("LOW");
    expect(windowOn("2026-09-05", "halloween").phase).toBe("research");
    expect(windowOn("2026-09-05", "halloween").lateEntryRisk).toBe("LOW");
    expect(windowOn("2026-10-04", "halloween").lateEntryRisk).toBe("MEDIUM");
    expect(windowOn("2026-10-12", "halloween").lateEntryRisk).toBe("HIGH");
    const late = windowOn("2026-10-20", "halloween");
    expect(late.phase).toBe("closing");
    expect(late.lateEntryRisk).toBe("TOO_LATE");
    const closed = windowOn("2026-11-01", "halloween");
    expect(closed.phase).toBe("closed");
    expect(closed.lateEntryRisk).toBe("TOO_LATE");
    expect(closed.daysRemaining).toBe(0);
  });

  it("never gets less risky as the days pass, for every event", () => {
    for (const e of ukSeasonalCalendar(2027)) {
      let prev = -1;
      const start = new Date(`${e.researchStart}T12:00:00Z`).getTime() - 30 * 86_400_000;
      const end = new Date(`${e.sellingEnd}T12:00:00Z`).getTime() + 5 * 86_400_000;
      for (let t = start; t <= end; t += 86_400_000) {
        const w = evaluateSeasonalWindow(e, new Date(t))!;
        const r = RISK_ORDER.indexOf(w.lateEntryRisk);
        expect(r, `${e.eventId} ${new Date(t).toISOString()}`).toBeGreaterThanOrEqual(prev);
        prev = r;
        expect(w.daysRemaining).toBeGreaterThanOrEqual(0);
      }
      expect(prev).toBe(RISK_ORDER.indexOf("TOO_LATE"));
    }
  });

  it("is TOO_LATE exactly when fewer days remain than the sourcing + listing lead time", () => {
    const e = entry(2026, "christmas");
    const end = new Date(`${e.sellingEnd}T12:00:00Z`).getTime();
    const on = (daysLeft: number) => evaluateSeasonalWindow(e, new Date(end - daysLeft * 86_400_000))!;
    expect(on(LISTING_LEAD_DAYS - 1).lateEntryRisk).toBe("TOO_LATE");
    expect(on(LISTING_LEAD_DAYS).lateEntryRisk).not.toBe("TOO_LATE");
    expect(on(CLOSING_SOON_DAYS).phase).toBe("closing");
    expect(on(CLOSING_SOON_DAYS + 1).phase).toBe("selling");
  });

  it("explains the risk in the reasons", () => {
    expect(windowOn("2026-10-20", "halloween").reasons.join(" ")).toMatch(/TOO LATE/);
    expect(windowOn("2026-09-05", "halloween").reasons.join(" ")).toMatch(/Late-entry risk LOW/);
    expect(windowOn("2026-12-23", "christmas").reasons.join(" ")).toMatch(/standard-post/);
  });
});

describe("window helpers", () => {
  it("windowOpenedBetween uses (from, to] at day granularity", () => {
    const w = { researchStart: "2026-10-15" };
    expect(windowOpenedBetween(w, at("2026-10-14"), at("2026-10-15"))).toBe(true);
    expect(windowOpenedBetween(w, at("2026-10-01"), at("2026-10-31"))).toBe(true);
    expect(windowOpenedBetween(w, at("2026-10-15"), at("2026-10-20"))).toBe(false);
    expect(windowOpenedBetween(w, at("2026-10-01"), at("2026-10-14"))).toBe(false);
    expect(windowOpenedBetween(w, new Date("bad"), at("2026-10-20"))).toBe(false);
  });

  it("windowClosingWithin is true only while the selling window ends within the given days", () => {
    const w = { sellingEnd: "2026-12-20" };
    expect(windowClosingWithin(w, at("2026-12-10"), 14)).toBe(true);
    expect(windowClosingWithin(w, at("2026-12-20"), 0)).toBe(true);
    expect(windowClosingWithin(w, at("2026-11-20"), 14)).toBe(false);
    expect(windowClosingWithin(w, at("2026-12-21"), 14)).toBe(false); // already closed
    expect(windowClosingWithin(w, at("2026-12-10"), Number.NaN)).toBe(false);
  });

  it("parseSeasonalView accepts the four views and falls back to NOW", () => {
    expect(parseSeasonalView("NEXT_60")).toBe("NEXT_60");
    expect(parseSeasonalView("next-30")).toBe("NEXT_30");
    expect(parseSeasonalView(["next_90"])).toBe("NEXT_90");
    expect(parseSeasonalView("garbage")).toBe("NOW");
    expect(parseSeasonalView(undefined)).toBe("NOW");
    expect(SEASONAL_VIEWS).toEqual(["NOW", "NEXT_30", "NEXT_60", "NEXT_90"]);
  });
});

describe("productSeasonality", () => {
  const oct4 = at("2026-10-04");

  it("finds a pumpkin carving kit relevant to Halloween", () => {
    const m = productSeasonality({ title: "Pumpkin carving kit" }, oct4);
    expect(m[0].eventId).toBe("halloween");
    expect(m[0].relevance).toBeGreaterThanOrEqual(60);
    expect(m[0].matchedTerms).toContain("pumpkin carving");
    expect(m[0].phase).toBe("selling");
  });

  it("finds a USB desk fan relevant to Summer (within a long enough horizon)", () => {
    const m = productSeasonality({ title: "USB desk fan" }, at("2027-05-01"));
    expect(m[0].eventId).toBe("summer");
    expect(m[0].matchedTerms).toContain("desk fan");
    // in October, summer research is months away: outside the default 120-day horizon…
    expect(productSeasonality({ title: "USB desk fan" }, oct4)).toEqual([]);
    // …but found with a full-year horizon
    expect(productSeasonality({ title: "USB desk fan" }, oct4, 366)[0].eventId).toBe("summer");
  });

  it("treats plain items as evergreen", () => {
    expect(productSeasonality({ title: "Stainless steel 6-pack of AA batteries" }, oct4, 366)).toEqual([]);
    expect(productSeasonality({ title: "Duracell AA batteries, 12 pack" }, oct4, 366)).toEqual([]);
  });

  it("uses word boundaries — 'fantastic' doesn't trigger 'fan'", () => {
    expect(productSeasonality({ title: "Fantastic kitchen knife set" }, oct4, 366).map((m) => m.eventId)).not.toContain("summer");
    expect(productSeasonality({ title: "Fanta glass bottle opener" }, oct4, 366).map((m) => m.eventId)).not.toContain("summer");
    expect(productSeasonality({ title: "Ceiling fan" }, oct4, 366).map((m) => m.eventId)).toContain("summer");
    expect(productSeasonality({ title: "Desk fans twin pack" }, oct4, 366).map((m) => m.eventId)).toContain("summer"); // plural
  });

  it("avoids common false positives", () => {
    const evs = (title: string) => productSeasonality({ title }, oct4, 366).map((m) => m.eventId);
    expect(evs("2kW fan heater with thermostat")).toContain("winter");
    expect(evs("2kW fan heater with thermostat")).not.toContain("summer");
    expect(evs("Heart rate monitor chest strap")).not.toContain("valentines");
    expect(evs("Rose gold phone case")).not.toContain("valentines");
    expect(evs("Costume jewellery earrings")).not.toContain("halloween");
    expect(evs("Unisex cotton T-shirt")).not.toContain("freshers");
    expect(evs("Valentine's Day heart necklace")).toContain("valentines");
    expect(evs("Mother's Day gift box")).toContain("mothers-day");
  });

  it("weights the title above the category above the features", () => {
    const title = productSeasonality({ title: "Halloween decoration" }, oct4)[0];
    const cat = productSeasonality({ title: "Hanging decoration", category: "Halloween" }, oct4)[0];
    const feat = productSeasonality({ title: "Hanging decoration", features: ["Great for Halloween"] }, oct4)[0];
    expect(title.relevance).toBeGreaterThan(cat.relevance);
    expect(cat.relevance).toBeGreaterThan(feat.relevance);
    // one weak associated word in a bullet point isn't enough to call a product seasonal
    expect(productSeasonality({ title: "Steel water bottle", features: ["Made with love"] }, oct4, 366)).toEqual([]);
  });

  it("returns integer relevance in 1–100, best first, one entry per event", () => {
    const m = productSeasonality({ title: "Christmas Halloween pumpkin santa costume gift set", category: "Seasonal Decorations", features: ["festive", "spooky"] }, oct4, 366);
    expect(m.length).toBeGreaterThan(1);
    for (const x of m) {
      expect(Number.isInteger(x.relevance)).toBe(true);
      expect(x.relevance).toBeGreaterThan(0);
      expect(x.relevance).toBeLessThanOrEqual(100);
      expect(x.matchedTerms.length).toBeGreaterThan(0);
    }
    for (let i = 1; i < m.length; i++) expect(m[i - 1].relevance).toBeGreaterThanOrEqual(m[i].relevance);
    expect(new Set(m.map((x) => x.eventId)).size).toBe(m.length);
  });

  it("copes with odd input", () => {
    expect(productSeasonality({ title: "" }, oct4)).toEqual([]);
    expect(productSeasonality({ title: "Pumpkin", category: null, features: [] }, oct4)[0].eventId).toBe("halloween");
    expect(productSeasonality({ title: "Pumpkin" }, oct4, Number.NaN)[0].eventId).toBe("halloween");
  });
});

describe("seasonalRelevance", () => {
  it("returns score null and evergreen for products with no seasonal relevance (neutral, not a penalty)", () => {
    const r = seasonalRelevance({ title: "Stainless steel 6-pack of AA batteries" }, at("2026-10-04"));
    expect(r.score).toBeNull();
    expect(r.evergreen).toBe(true);
    expect(r.best).toBeNull();
    expect(r.matches).toEqual([]);
    expect(r.reasons.length).toBeGreaterThan(0);
    expect(r.reasons.every((x) => x.impact === "neutral")).toBe(true);
    expect(r.summary).toMatch(/evergreen/i);
    expect(CONFIDENCE_ORDER.indexOf(r.confidence.level)).toBeLessThanOrEqual(CONFIDENCE_ORDER.indexOf("MEDIUM"));
  });

  it("scores timing lower when the window is closing than when it is in research", () => {
    const p = { title: "Pumpkin carving kit" };
    const research = seasonalRelevance(p, at("2026-09-05"));
    const selling = seasonalRelevance(p, at("2026-10-04"));
    const closing = seasonalRelevance(p, at("2026-10-20"));
    expect(research.best?.phase).toBe("research");
    expect(closing.best?.phase).toBe("closing");
    expect(research.score!).toBeGreaterThan(selling.score!);
    expect(selling.score!).toBeGreaterThan(closing.score!);
    expect(closing.score!).toBeLessThan(30);
    expect(closing.windowClosingSoon).toBe(true);
    expect(research.windowClosingSoon).toBe(false);
    expect(closing.reasons.some((x) => x.impact === "negative")).toBe(true);
    expect(closing.reasons.map((x) => x.label)).toContain("Next window");
    expect(research.reasons.some((x) => x.impact === "positive")).toBe(true);
  });

  it("flags a window opening soon", () => {
    const r = seasonalRelevance({ title: "Electric heated throw blanket" }, at("2026-10-04"));
    expect(r.best?.eventId).toBe("winter");
    expect(r.windowOpeningSoon).toBe(true);
    expect(r.score!).toBeGreaterThan(50);
  });

  it("scores low when the relevant window has closed and the next one is far away", () => {
    const r = seasonalRelevance({ title: "Pumpkin carving kit" }, at("2026-11-10"));
    expect(r.best?.eventId).toBe("halloween");
    expect(r.best?.phase).toBe("upcoming");
    expect(r.score!).toBeLessThanOrEqual(25);
    expect(r.windowOpeningSoon).toBe(false);
  });

  it("explains itself and never claims to be demand data", () => {
    const r = seasonalRelevance({ title: "Christmas tree baubles set" }, at("2026-10-04"));
    expect(r.best?.eventId).toBe("christmas");
    expect(r.reasons.map((x) => x.label)).toEqual(expect.arrayContaining(["Seasonal match", "Timing", "Calendar only"]));
    expect(r.reasons.find((x) => x.label === "Calendar only")?.detail).toMatch(/not a demand/);
    expect(r.confidence.reasons.length).toBeGreaterThan(0);
    expect(r.confidence.score).toBeLessThanOrEqual(r.best!.confidence.score);
  });

  it("returns INSUFFICIENT DATA without a title or valid date", () => {
    const noTitle = seasonalRelevance({ title: "   " }, at("2026-10-04"));
    expect(noTitle.score).toBeNull();
    expect(noTitle.evergreen).toBe(false);
    expect(noTitle.confidence.level).toBe("INSUFFICIENT_DATA");
    const badDate = seasonalRelevance({ title: "Pumpkin carving kit" }, new Date("nope"));
    expect(badDate.score).toBeNull();
    expect(badDate.confidence.level).toBe("INSUFFICIENT_DATA");
  });

  it("works on a real (demo-labelled) analysed product", async () => {
    const a = await demoAnalysis("B0DEMO0002");
    const r = seasonalRelevance({ title: a.product.title, category: a.product.category, features: a.product.features }, at("2026-10-04"));
    expect(r.score === null || (r.score >= 0 && r.score <= 100)).toBe(true);
    expect(r.evergreen).toBe(r.score === null);
    assertClean(r);
  });
});

describe("robustness", () => {
  const products = [
    { title: "Pumpkin carving kit" },
    { title: "USB desk fan" },
    { title: "Stainless steel 6-pack of AA batteries" },
    { title: "Mother's Day pamper set for mum", category: "Beauty" },
    { title: "Kids school backpack with pencil case" },
    { title: "Camping tent 4 person", features: ["Waterproof", "Festival ready"] },
    { title: "Wedding guest book", category: "Party Supplies" },
  ];

  it("never outputs NaN, undefined or invalid dates across three years of dates", () => {
    const start = Date.UTC(2026, 0, 1);
    for (let t = start; t < Date.UTC(2029, 0, 1); t += 5 * 86_400_000) {
      const d = new Date(t + 43_200_000);
      for (const v of SEASONAL_VIEWS) {
        const ws = seasonalWindows(d, v);
        assertClean(ws);
        for (const w of ws) {
          for (const x of [w.researchStart, w.sellingStart, w.peak, w.sellingEnd]) expect(x).toMatch(ISO);
          expect(w.daysRemaining).toBeGreaterThanOrEqual(0);
          expect(timingScore(w)).toBeGreaterThanOrEqual(0);
        }
      }
      for (const p of products) {
        const r = seasonalRelevance(p, d);
        assertClean(r);
        if (r.score !== null) {
          expect(r.score).toBeGreaterThanOrEqual(0);
          expect(r.score).toBeLessThanOrEqual(100);
        }
      }
    }
  });

  it("is deterministic and treats the date as a UTC calendar day", () => {
    expect(seasonalWindows(new Date("2026-10-04T00:00:00Z"), "NEXT_90")).toEqual(seasonalWindows(new Date("2026-10-04T23:59:59Z"), "NEXT_90"));
    expect(seasonalRelevance({ title: "Pumpkin carving kit" }, at("2026-10-04"))).toEqual(seasonalRelevance({ title: "Pumpkin carving kit" }, at("2026-10-04")));
  });
});

describe("timing call (WHY NOW, never demand)", () => {
  const base = { name: "Christmas", daysUntilResearch: 0, daysUntilSellingStart: 20, daysRemaining: 60, daysUntilPeak: 50 };
  it("gives one plain call per phase and risk", () => {
    expect(timingCall({ ...base, phase: "upcoming", lateEntryRisk: "LOW", daysUntilResearch: 30 }).call).toBe("TOO_EARLY");
    expect(timingCall({ ...base, phase: "research", lateEntryRisk: "LOW" }).call).toBe("RESEARCH_NOW");
    expect(timingCall({ ...base, phase: "selling", lateEntryRisk: "LOW" }).call).toBe("LIST_NOW");
    expect(timingCall({ ...base, phase: "closing", lateEntryRisk: "HIGH", daysRemaining: 14 }).call).toBe("LATE_ENTRY");
    expect(timingCall({ ...base, phase: "closing", lateEntryRisk: "TOO_LATE", daysRemaining: 5 }).call).toBe("TOO_LATE");
    expect(timingCall({ ...base, phase: "closed", lateEntryRisk: "TOO_LATE", daysRemaining: 0 }).call).toBe("TOO_LATE");
  });
  it("explains why now in calendar terms only", () => {
    const r = timingCall({ ...base, phase: "research", lateEntryRisk: "LOW", daysUntilSellingStart: 8 });
    expect(r.whyNow).toMatch(/inside the ~12-day lead time/);
    expect(r.whyNow).not.toMatch(/demand|sales|sell-through/i);
  });
});
