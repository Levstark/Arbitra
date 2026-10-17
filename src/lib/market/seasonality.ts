import type { VelocityPattern } from "./velocity";

/**
 * Seasonality — EVERGREEN · SEASONAL · EVENT-DRIVEN · TEMPORARY SPIKE · DECLINING.
 *
 * Combines Arbitra's own sales history (only with ~10+ months of coverage can a yearly pattern
 * be seen) with the UK seasonal calendar. With less history it says "POSSIBLE …" or
 * "LIKELY EVERGREEN" — the calendar is timing context, never proof of demand.
 */

export type SeasonClass = "EVERGREEN" | "SEASONAL" | "EVENT_DRIVEN" | "TEMPORARY_SPIKE" | "DECLINING";
export const SEASON_LABELS: Record<SeasonClass, string> = { EVERGREEN: "EVERGREEN", SEASONAL: "SEASONAL", EVENT_DRIVEN: "EVENT-DRIVEN", TEMPORARY_SPIKE: "TEMPORARY SPIKE", DECLINING: "DECLINING" };

export interface CalendarContext {
  evergreen: boolean;
  best: { name: string; kind: "event" | "season" } | null;
}

export interface SeasonalityIntel {
  seasonClass: SeasonClass;
  /** True when history is too short to confirm it. */
  possible: boolean;
  label: string;
  detail: string;
  event: string | null;
  historyDays: number;
  /** Month (01–12) holding the largest share of observed sales, when history allows. */
  peakMonth: string | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function seasonality(monthly: Map<string, number>, historyDays: number, patterns: VelocityPattern[], calendar: CalendarContext | null): SeasonalityIntel {
  const total = [...monthly.values()].reduce((a, b) => a + b, 0);
  const longHistory = historyDays >= 300;
  let peakMonth: string | null = null;
  let peakShare = 0;
  if (total) {
    const byMonth = new Map<string, number>();
    for (const [k, v] of monthly) byMonth.set(k.slice(5, 7), (byMonth.get(k.slice(5, 7)) ?? 0) + v);
    for (const [m, v] of byMonth) if (v / total > peakShare) {
      peakShare = v / total;
      peakMonth = m;
    }
  }
  const event = calendar?.best && !calendar.evergreen ? calendar.best : null;

  if (patterns.includes("DECLINING_INTEREST")) {
    return { seasonClass: "DECLINING", possible: historyDays < 90, label: historyDays < 90 ? "POSSIBLY DECLINING" : "DECLINING", detail: "Recent sales are falling compared with the period before", event: event?.name ?? null, historyDays, peakMonth };
  }
  if (patterns.includes("RECENT_SPIKE") && !event) {
    return { seasonClass: "TEMPORARY_SPIKE", possible: historyDays < 90, label: historyDays < 90 ? "POSSIBLE TEMPORARY SPIKE" : "TEMPORARY SPIKE", detail: "The last 7 days sold far faster than the last 3 months — it may not last", event: null, historyDays, peakMonth };
  }
  if (longHistory && total >= 12) {
    if (peakShare >= 0.3) {
      const cls: SeasonClass = event?.kind === "event" ? "EVENT_DRIVEN" : "SEASONAL";
      return { seasonClass: cls, possible: false, label: cls === "EVENT_DRIVEN" ? `EVENT-DRIVEN${event ? ` (${event.name})` : ""}` : "SEASONAL", detail: `${Math.round(peakShare * 100)}% of observed sales fall in ${MONTHS[Number(peakMonth) - 1]}`, event: event?.name ?? null, historyDays, peakMonth };
    }
    return { seasonClass: "EVERGREEN", possible: false, label: "EVERGREEN", detail: "Sales are spread across the year in Arbitra's history", event: null, historyDays, peakMonth };
  }
  if (event) {
    const cls: SeasonClass = event.kind === "event" ? "EVENT_DRIVEN" : "SEASONAL";
    return { seasonClass: cls, possible: true, label: cls === "EVENT_DRIVEN" ? `POSSIBLY EVENT-DRIVEN (${event.name})` : "POSSIBLE SEASONAL PATTERN", detail: `The UK calendar links it to ${event.name}; Arbitra needs about a year of history to confirm a pattern`, event: event.name, historyDays, peakMonth };
  }
  return { seasonClass: "EVERGREEN", possible: true, label: "LIKELY EVERGREEN", detail: "No UK seasonal event matches it; a year of history will confirm", event: null, historyDays, peakMonth };
}
