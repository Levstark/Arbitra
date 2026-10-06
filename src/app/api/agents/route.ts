import { apiRoute } from "@/lib/api/handler";
import { AGENT_REGISTRY, CORE_POLICY } from "@/lib/agents/registry";
import { APPROVAL_REQUIRED_CAPABILITIES, CAPABILITY_LABELS, FORBIDDEN_CAPABILITIES } from "@/lib/agents/permissions";
import { AGENT_DESCRIPTIONS, AGENT_LABELS, AGENT_ROLES } from "@/lib/agents/types";

/**
 * GET /api/agents → the agent catalogue: every agent, what it looks at, the read-only tools and
 * capabilities it is allowed, and the actions NO agent can ever perform.
 */
export const GET = apiRoute(async () => ({
  agents: AGENT_ROLES.map((role) => {
    const policy = role === "ARBITRA_CORE" ? CORE_POLICY : AGENT_REGISTRY.get(role)?.policy;
    return { role, label: AGENT_LABELS[role], description: AGENT_DESCRIPTIONS[role], capabilities: [...(policy?.capabilities ?? [])], tools: [...(policy?.tools ?? [])], critical: AGENT_REGISTRY.get(role)?.critical ?? false };
  }),
  forbidden: FORBIDDEN_CAPABILITIES.map((c) => ({ capability: c, label: CAPABILITY_LABELS[c] })),
  approvalRequired: APPROVAL_REQUIRED_CAPABILITIES.map((c) => ({ capability: c, label: CAPABILITY_LABELS[c], granted: false })),
}));
