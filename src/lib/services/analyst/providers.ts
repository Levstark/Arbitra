import "server-only";
import { env } from "@/lib/env";
import { DETERMINISTIC_PROVIDER, NARRATIVE_SYSTEM_PROMPT, type AnalystLanguageProvider, type NarrativeInput } from "@/lib/analyst/provider";

/**
 * Narrative providers for the analyst. Default: none (deterministic engine only — free, no
 * API keys). Optional: a LOCAL model through Ollama (free, runs on the user's own machine).
 * No paid provider is wired in. Any narrative is still validated against the grounded answer
 * (`acceptNarrative`) before it is shown; otherwise it is discarded.
 */

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function ollamaProvider(url: string, model: string, fetchImpl: typeof fetch = fetch): AnalystLanguageProvider {
  let base: URL | null = null;
  try {
    base = new URL(url);
  } catch {
    base = null;
  }
  // Only a model on this machine: analyst answers never leave it through this provider.
  const local = Boolean(base && LOCAL_HOSTS.has(base.hostname));
  return {
    id: "ollama",
    label: `Local model (Ollama: ${model})`,
    local: true,
    isConfigured: () => local,
    async narrate(input: NarrativeInput) {
      if (!base || !local) return null;
      const res = await fetchImpl(new URL("/api/generate", base), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          system: NARRATIVE_SYSTEM_PROMPT,
          prompt: `Question: ${input.question}\nHeadline: ${input.headline}\nVerdict: ${input.verdict ?? "none"}\nConfidence: ${input.confidence}\nStatements:\n${input.statements.map((s) => `- ${s}`).join("\n")}\nUnavailable:\n${input.unavailable.map((s) => `- ${s}`).join("\n") || "- none"}`,
          options: { temperature: 0 },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) return null;
      const json = (await res.json().catch(() => null)) as { response?: unknown } | null;
      return typeof json?.response === "string" ? json.response : null;
    },
  };
}

export function getAnalystProvider(): AnalystLanguageProvider {
  const e = env();
  if (e.ANALYST_LLM_PROVIDER === "ollama") return ollamaProvider(e.OLLAMA_URL, e.OLLAMA_MODEL);
  return DETERMINISTIC_PROVIDER;
}
