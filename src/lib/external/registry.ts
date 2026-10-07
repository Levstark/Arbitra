import "server-only";
import type { ExternalConnector } from "./connector";
import { companiesHouseConnector } from "./connectors/companies-house";
import { fxConnector } from "./connectors/fx";
import { gdeltConnector } from "./connectors/gdelt";
import { openFoodFactsConnector } from "./connectors/open-food-facts";
import { youtubeConnector } from "./connectors/youtube";
import type { LiveConnectorId } from "./types";

/** The live connectors, by id. Placeholders (eBay, Amazon Creators, Descripio, Pinterest) are in connectors/placeholders.ts. */
export const CONNECTORS: { [K in LiveConnectorId]: ExternalConnector<Record<string, unknown>> } = {
  youtube: youtubeConnector as unknown as ExternalConnector<Record<string, unknown>>,
  companies_house: companiesHouseConnector as unknown as ExternalConnector<Record<string, unknown>>,
  gdelt: gdeltConnector as unknown as ExternalConnector<Record<string, unknown>>,
  fx: fxConnector as unknown as ExternalConnector<Record<string, unknown>>,
  open_food_facts: openFoodFactsConnector as unknown as ExternalConnector<Record<string, unknown>>,
};
