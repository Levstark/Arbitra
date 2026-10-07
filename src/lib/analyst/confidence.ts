import { clamp, confidenceLevelForScore } from "@/lib/intelligence/core";
import { PROVENANCE_WEIGHT, ageInDays } from "./provenance";
import type { AnalystConfidence, ConfidenceFactor, EvidenceRef } from "./types";

/**
 * Analyst confidence engine (pure).
 *
 * How much the analyst can trust ITS OWN CONCLUSION — deliberately independent of the
 * opportunity score (a product can score 80 on thin evidence, or 30 on excellent evidence).
 * It looks at source quality and provenance, independent sources, repeated observations,
 * freshness, own-store verification, imported research, contradictions, missing fields and
 * how much of the conclusion rests on inference. Demo data can never exceed LOW.
 */

export interface AnalystConfidenceInput {
  /** The evidence the conclusion rests on. */
  evidence: EvidenceRef[];
  contradictions: number;
  /** Names of critical inputs that are missing (e.g. "Sold-price evidence"). */
  missingCritical: string[];
  now: Date;
  /** The subject is demo data (caps confidence). */
  isDemo?: boolean;
}

const DERIVED = new Set(["INFERRED", "DEMO", "UNAVAILABLE"]);
export const DEMO_CONFIDENCE_CAP = 35;

export function analystConfidence(i: AnalystConfidenceInput): AnalystConfidence {
  const factors: ConfidenceFactor[] = [];
  // External Intelligence (YouTube, news, the company register, FX, community data) is context
  // with its own limits — it is cited, but it never adds confidence to a commercial conclusion.
  const usable = i.evidence.filter((e) => e.provenance !== "UNAVAILABLE" && e.provenance !== "EXTERNAL_API" && e.provenance !== "THIRD_PARTY");
  if (!usable.length) {
    return {
      score: 0,
      level: "INSUFFICIENT_DATA",
      factors: [{ key: "no-evidence", label: "No usable evidence", effect: 0, detail: "Arbitra has no stored data that answers this." }],
      summary: "INSUFFICIENT DATA — there is no stored evidence for this conclusion.",
    };
  }
  const push = (key: string, label: string, effect: number, detail: string) => factors.push({ key, label, effect: Math.round(effect), detail });
  push("base", "Starting point", 15, "Every conclusion starts low and earns confidence from its evidence.");

  // 1. source quality / provenance
  // UK calendar entries are rule-based dates (fixed or computed), not inferred market data
  const isCalendar = (e: EvidenceRef) => e.kind === "calendar" && e.freshness === "TIMELESS";
  const weight = (e: EvidenceRef) => (isCalendar(e) ? 0.85 : PROVENANCE_WEIGHT[e.provenance]);
  const quality = usable.reduce((s, e) => s + weight(e), 0) / usable.length;
  const classes = [...new Set(usable.map((e) => e.provenance))];
  push("quality", "Source quality", quality * 25, `Average reliability ${Math.round(quality * 100)}% across ${usable.length} evidence item${usable.length === 1 ? "" : "s"} (${classes.join(", ").replace(/_/g, " ")}).`);

  // 2. independent (non-derived) sources
  const independent = new Set(usable.filter((e) => !DERIVED.has(e.provenance) || isCalendar(e)).map((e) => `${e.provenance}|${e.source.split(" — ")[0]}`));
  const indPts = [0, 8, 13, 17, 20][Math.min(4, independent.size)];
  push("independent", "Independent sources", indPts, independent.size ? `${independent.size} independent source${independent.size === 1 ? "" : "s"} (scores and calculations Arbitra derives don't count as independent).` : "No independent source — the conclusion rests only on derived or demo data.");

  // 3. repeated observations over time
  const days = new Set(usable.filter((e) => e.observedAt).map((e) => e.observedAt!.slice(0, 10)));
  const obsPts = [0, 3, 6, 8, 10][Math.min(4, days.size)];
  push("observations", "Observations over time", obsPts, `${days.size} distinct observation date${days.size === 1 ? "" : "s"}.`);

  // 4. freshness of the newest real (non-derived) evidence
  const real = usable.filter((e) => !DERIVED.has(e.provenance) && e.observedAt);
  const pool = real.length ? real : usable.filter((e) => e.observedAt);
  const ages = pool.map((e) => ageInDays(e.observedAt, i.now)).filter((a): a is number => a !== null);
  let freshPts = 6;
  let freshDetail = "Age of the evidence is unknown.";
  if (!ages.length && usable.every(isCalendar)) {
    freshPts = 20;
    freshDetail = "Calendar dates — they don't go stale.";
  } else if (ages.length) {
    const newest = Math.min(...ages);
    freshPts = newest < 2 ? 20 : newest < 7 ? 16 : newest <= 28 ? 10 : 4;
    freshDetail = `Newest evidence is ${newest < 1 ? "less than a day" : `${Math.round(newest)} day${Math.round(newest) === 1 ? "" : "s"}`} old.`;
    const staleShare = ages.filter((a) => a > 28).length / ages.length;
    if (staleShare > 0.5) {
      freshPts -= 5;
      freshDetail += ` ${Math.round(staleShare * 100)}% of it is over four weeks old.`;
    }
  }
  push("freshness", "Freshness", freshPts, freshDetail);

  // 5. own-store verification
  if (usable.some((e) => e.provenance === "OWN_STORE_VERIFIED")) push("own-store", "Own-store verification", 10, "Includes OWN STORE VERIFIED DATA from your Seller Hub reports.");
  // 6. imported research
  if (usable.some((e) => e.kind === "research")) push("research", "Imported research", 6, "Includes eBay Product Research you supplied.");

  // 7. contradictions
  if (i.contradictions > 0) push("contradictions", "Contradictory evidence", -Math.min(30, i.contradictions * 10), `${i.contradictions} piece${i.contradictions === 1 ? "" : "s"} of evidence point${i.contradictions === 1 ? "s" : ""} the other way.`);
  // 8. missing critical inputs
  if (i.missingCritical.length) push("missing", "Missing critical data", -Math.min(25, i.missingCritical.length * 5), `Missing: ${i.missingCritical.join("; ")}.`);
  // 9. dependence on inference
  const inferredShare = usable.filter((e) => e.provenance === "INFERRED" && !isCalendar(e)).length / usable.length;
  if (inferredShare > 0.5) push("inference", "Relies on inference", -Math.min(20, (inferredShare - 0.5) * 40), `${Math.round(inferredShare * 100)}% of the evidence is INFERRED (derived by Arbitra) rather than observed or imported.`);

  let scoreValue = clamp(factors.reduce((s, f) => s + f.effect, 0), 0, 100);
  const demo = Boolean(i.isDemo) || (usable.every((e) => e.provenance === "DEMO" || e.provenance === "INFERRED") && usable.some((e) => e.provenance === "DEMO"));
  if (demo && scoreValue > DEMO_CONFIDENCE_CAP) {
    push("demo", "Demo data cap", DEMO_CONFIDENCE_CAP - scoreValue, "Demo data is never real, so confidence is capped at LOW.");
    scoreValue = DEMO_CONFIDENCE_CAP;
  }
  scoreValue = Math.round(scoreValue);
  const level = confidenceLevelForScore(scoreValue);
  const top = [...factors].filter((f) => f.key !== "base").sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, 2);
  return {
    score: scoreValue,
    level,
    factors,
    summary: `${level.replace(/_/g, " ")} (${scoreValue}/100) — ${top.map((f) => `${f.label.toLowerCase()} ${f.effect >= 0 ? "+" : ""}${f.effect}`).join(", ")}.`,
  };
}
