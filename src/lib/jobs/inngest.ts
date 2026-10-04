import { Inngest } from "inngest";
import { failScan, finishScan, prepareScan, processScanItem } from "@/lib/services/scan-service";

/**
 * Inngest client + scan function (Inngest SDK v4).
 * Local: `npm run inngest:dev` (Inngest Dev Server) with JOB_RUNNER=inngest and INNGEST_DEV=1.
 * Production: set INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY.
 */
export const inngest = new Inngest({ id: "arbitra" });

export const runScanFunction = inngest.createFunction(
  { id: "run-scan", triggers: { event: "arbitra/scan.created" }, retries: 2, concurrency: { limit: 2 } },
  async ({ event, step }) => {
    const scanId = (event.data as { scanId: string }).scanId;
    try {
      const items = await step.run("prepare", () => prepareScan(scanId));
      for (let i = 0; i < items.length; i++) {
        await step.run(`item-${i}`, () => processScanItem(scanId, items[i]));
      }
      await step.run("finish", () => finishScan(scanId));
    } catch (err) {
      await step.run("mark-failed", () => failScan(scanId, err instanceof Error ? err.message : "Background job failed"));
      throw err;
    }
    return { scanId };
  },
);

export const inngestFunctions = [runScanFunction];
