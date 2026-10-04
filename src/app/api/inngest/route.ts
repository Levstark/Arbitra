import { serve } from "inngest/next";
import { inngest, inngestFunctions } from "@/lib/jobs/inngest";

/** Inngest endpoint (only used when JOB_RUNNER=inngest). Requests are verified with INNGEST_SIGNING_KEY. */
export const { GET, POST, PUT } = serve({ client: inngest, functions: inngestFunctions });
