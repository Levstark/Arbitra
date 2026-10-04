import "server-only";
import { env } from "@/lib/env";

/**
 * Job queue facade.
 *  - JOB_RUNNER=inline (default): runs the scan in this Node process, writing
 *    progress to the database. Ideal for local use; not for serverless hosting.
 *  - JOB_RUNNER=inngest: sends an event to Inngest, which calls /api/inngest and
 *    runs each scan item as a durable, retryable step (Vercel-compatible).
 */
export async function enqueueScan(scanId: string) {
  if (env().JOB_RUNNER === "inngest") {
    const { inngest } = await import("./inngest");
    await inngest.send({ name: "arbitra/scan.created", data: { scanId } });
    return;
  }
  const { runScanInline } = await import("@/lib/services/scan-service");
  // Fire-and-forget: the HTTP response returns immediately; progress lives in the DB.
  setTimeout(() => {
    void runScanInline(scanId);
  }, 0);
}
