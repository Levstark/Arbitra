import type { AgentDefinition } from "./context";
import { EVIDENCE_AUDITOR } from "./auditor";
import { validatePolicy, type AgentPolicy } from "./permissions";
import { SPECIALIST_DEFINITIONS } from "./specialists";
import { AGENT_ROLES, type AgentRole } from "./types";

/**
 * Agent registry. Every definition's policy is validated when the registry is built: an agent
 * that asks for a forbidden capability (buying, ordering, editing live listings, messaging,
 * credentials, payment, bypassing auth / marketplace rules / CAPTCHA, outbound calls), a
 * capability that needs a user-approval flow, or an unregistered tool is rejected — it can
 * never be invoked. New agents or capabilities are added here and pass the same checks.
 */

export type AgentRegistry = ReadonlyMap<AgentRole, AgentDefinition>;

/** ARBITRA CORE's own policy: it reads case files to set the baseline and states unavailable facts. */
export const CORE_POLICY: AgentPolicy = {
  role: "ARBITRA_CORE",
  capabilities: ["analyse", "compare", "read_evidence", "read_own_store", "recommend"],
  tools: ["getProductIntelligence", "getImportedEvidence", "getBrowserEvidence", "getSignals", "searchProducts", "searchSellers", "getOwnBusinessPerformance"],
};

export function defineRegistry(defs: AgentDefinition[]): AgentRegistry {
  validatePolicy(CORE_POLICY);
  const map = new Map<AgentRole, AgentDefinition>();
  for (const def of defs) {
    if (!(AGENT_ROLES as readonly string[]).includes(def.role) || def.role === "ARBITRA_CORE") throw new Error(`Unknown or reserved agent role: ${def.role}`);
    if (def.policy.role !== def.role) throw new Error(`Policy role ${def.policy.role} doesn't match agent ${def.role}`);
    if (map.has(def.role)) throw new Error(`Duplicate agent: ${def.role}`);
    validatePolicy(def.policy);
    map.set(def.role, Object.freeze({ ...def, policy: Object.freeze({ ...def.policy, capabilities: Object.freeze([...def.policy.capabilities]), tools: Object.freeze([...def.policy.tools]) }) }));
  }
  return map;
}

export const AGENT_REGISTRY: AgentRegistry = defineRegistry([...Object.values(SPECIALIST_DEFINITIONS), EVIDENCE_AUDITOR]);
