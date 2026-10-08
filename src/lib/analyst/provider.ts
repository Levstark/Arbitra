import { ungroundedNumbers } from "./guards";
import type { AnalystAnswer } from "./types";

/**
 * Language-provider abstraction for the analyst (pure contract).
 *
 * Arbitra's analyst is deterministic and complete WITHOUT any language model. A provider may
 * optionally rewrite the grounded answer as a short narrative — it receives ONLY the
 * structured answer (never raw database rows), and its text is accepted only if every number
 * in it already appears in the grounded answer and it makes no forbidden claims. Otherwise
 * the narrative is dropped and the deterministic answer stands. No provider is required, no
 * paid API is used by default, and no fake "AI" text is ever inserted.
 */

export interface AnalystLanguageProvider {
  id: string;
  label: string;
  /** Runs on the user's machine (e.g. Ollama) rather than a cloud API. */
  local: boolean;
  /** Configured and reachable enough to try. */
  isConfigured(): boolean;
  /** Return a narrative for the grounded answer, or null. Must not add facts. */
  narrate(input: NarrativeInput): Promise<string | null>;
}

export interface NarrativeInput {
  evidence?: Array<{ id: string; source: string; provenance: string; observedAt: string | null; display: string }>;
  question: string;
  headline: string;
  /** The grounded statements the narrative may use — nothing else. */
  statements: string[];
  verdict: string | null;
  confidence: string;
  unavailable: string[];
}

export const DETERMINISTIC_PROVIDER: AnalystLanguageProvider = {
  id: "deterministic",
  label: "Arbitra structured engine (no language model)",
  local: true,
  isConfigured: () => true,
  narrate: async () => null,
};

export const NARRATIVE_SYSTEM_PROMPT = [
  "You rewrite an ecommerce analyst's grounded findings as 2-4 short sentences of plain British English.",
  "Use ONLY the statements provided. Do not add numbers, products, sellers, sales figures or facts.",
  "Keep every provenance label (DIRECTLY OBSERVED, USER SUPPLIED, IMPORTED, OWN STORE VERIFIED DATA, INFERRED, UNAVAILABLE).",
  "If something is listed as unavailable, say it is unavailable. Never promise sales or profit.",
].join(" ");

export function narrativeInput(a: AnalystAnswer): NarrativeInput {
  return {
    evidence: a.evidence.slice(0, 50).map(({ id, source, provenance, observedAt, display }) => ({ id, source, provenance, observedAt, display })),
    question: a.question,
    headline: a.headline,
    statements: [...(a.verdict?.reasons ?? []), ...a.why, ...a.risks, ...a.opportunity, ...a.next].map((s) => s.text).slice(0, 30),
    verdict: a.verdict?.label ?? null,
    confidence: a.confidence.summary,
    unavailable: a.unavailable.map((s) => s.text),
  };
}

const FORBIDDEN = [
  /\bguarantee(d|s)?\b/i,
  /\bwill (definitely|certainly|surely) sell\b/i,
  /\brisk[- ]free\b/i,
  /\bcan'?t lose\b/i,
  /\b(official|verified) (ebay|amazon) (api )?data\b/i,
];

/** Accept generated text only if every number in it appears in the grounded sources and it makes no forbidden claim. */
export function acceptGroundedText(text: string, sources: string[]): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const t = text.trim();
  if (!t) reasons.push("empty");
  if (t.length > 1500) reasons.push("too long");
  const bad = ungroundedNumbers(t, sources);
  if (bad.length) reasons.push(`ungrounded numbers: ${bad.join(", ")}`);
  for (const re of FORBIDDEN) if (re.test(t)) reasons.push(`forbidden claim: ${re.source}`);
  return { ok: reasons.length === 0, reasons };
}

/** Accept a model narrative only if it is fully grounded in the deterministic answer. */
export function acceptNarrative(text: string, a: AnalystAnswer): { ok: boolean; reasons: string[] } {
  const sources = [
    a.headline,
    ...[...(a.verdict?.reasons ?? []), ...(a.verdict?.blockers ?? []), ...a.why, ...a.risks, ...a.opportunity, ...a.missing, ...a.next, ...a.unavailable].map((s) => s.text),
    ...a.evidence.map((e) => `${e.display} ${e.field}`),
    a.confidence.summary,
    String(a.confidence.score),
  ];
  return acceptGroundedText(text, sources);
}

/** Optionally attach a validated narrative from a provider; never fails the answer. */
export async function withNarrative(a: AnalystAnswer, provider: AnalystLanguageProvider, timeoutMs = 20_000): Promise<AnalystAnswer> {
  if (provider.id === DETERMINISTIC_PROVIDER.id || !provider.isConfigured()) return a;
  try {
    const text = await Promise.race([provider.narrate(narrativeInput(a)), new Promise<null>((r) => setTimeout(() => r(null), timeoutMs))]);
    if (!text) return { ...a, notes: [...a.notes, `${provider.label} returned no narrative — showing the structured answer.`] };
    const check = acceptNarrative(text, a);
    if (!check.ok) return { ...a, notes: [...a.notes, `${provider.label} narrative rejected (${check.reasons.join("; ")}) — showing the structured answer only.`] };
    return { ...a, provider: { id: provider.id, narrative: text.trim() } };
  } catch {
    return { ...a, notes: [...a.notes, `${provider.label} unavailable — showing the structured answer.`] };
  }
}
