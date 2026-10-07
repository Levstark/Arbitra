import { apiRoute, readJson } from "@/lib/api/handler";
import { AppError, toAppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
import { runMultiAgent, runSchema } from "@/lib/services/agents/engine";
import type { AgentEvent } from "@/lib/agents/types";

/**
 * POST /api/agents/runs/stream { objective, productIds?, sellerKeys?, conversationId? }
 * → application/x-ndjson: one JSON event per line, emitted as the run REALLY progresses —
 * plan (selected / skipped agents, tools to load) → evidence (tool timings) → wave →
 * agent_start / agent_end per agent → core → done { runId, result } (or error).
 * Same engine, same persistence and the same per-user scoping as POST /api/agents/runs.
 */
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`agent-run:${user.id}`, 10, 0.5)) throw new AppError("RATE_LIMITED", "Too many runs — wait a moment and try again.");
  const body = runSchema.parse(await readJson(req));
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: AgentEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          open = false;
        }
      };
      try {
        await runMultiAgent(user.id, body, { onEvent: send });
      } catch (err) {
        const e = toAppError(err);
        send({ type: "error", at: Date.now(), message: e.message });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
});
