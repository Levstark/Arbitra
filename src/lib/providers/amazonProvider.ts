import { AmazonCreatorsProvider, type CreatorsCredentials } from "./amazon/creatorsProvider";
import { ManualSourceProvider } from "./amazon/manualProvider";
import { DemoSourceProvider } from "./demo/demoProviders";
import type { SourceProductProvider } from "./types";

/**
 * Amazon (supplier) provider factory.
 * Priority in live mode: Amazon Creators API → captured/imported evidence → manual entry.
 * There is deliberately no scraping fallback.
 */

export type { CreatorsCredentials };

export function createAmazonProvider(opts: {
  mode: "demo" | "live";
  creators?: CreatorsCredentials | null;
  keepaApiKey?: string | null;
}): SourceProductProvider {
  if (opts.mode === "demo") return new DemoSourceProvider();
  if (opts.creators?.credentialId && opts.creators.credentialSecret && opts.creators.partnerTag) {
    return new AmazonCreatorsProvider(opts.creators);
  }
  return new ManualSourceProvider();
}
