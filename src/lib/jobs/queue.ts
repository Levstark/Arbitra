import "server-only";
import { env } from "@/lib/env";

/**
 * Job queue facade.
 *  - JOB_RUNNER=inline (default): runs the scan in this Node process, writing
 *    progress to the database (kept alive with `after` on serverless hosts, within their time limit).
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
  // The HTTP response returns immediately; progress lives in the DB. `after` keeps a serverless
  // function (Netlify) alive until the scan finishes, within the platform's time limit (60 s on
  // Netlify) — longer scans need JOB_RUNNER=inngest. Outside a request (tests, scripts) it falls
  // back to the event loop.
  try {
    const { after } = await import("next/server");
    after(() => runScanInline(scanId));
  } catch {
    setTimeout(() => {
      void runScanInline(scanId);
    }, 0);
  }
}
