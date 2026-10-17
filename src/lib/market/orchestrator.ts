import { buildMarketIntelligence, type MarketIntelligenceInput } from "./intelligence";

/**
 * One entry point for stored public market research. Capturing is user initiated;
 * this orchestrator never scrapes, invokes a paid provider or creates demo evidence.
 * Own-store/source evidence and provider availability remain in the shared product
 * decision pipeline; a SELL decision can enable listing only after this evidence check.
 */
export function MarketResearchOrchestrator(input: MarketIntelligenceInput) {
  const intelligence = buildMarketIntelligence(input);
  return { intelligence, research: intelligence.research };
}
