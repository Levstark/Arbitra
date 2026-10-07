import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getRun, listRuns } from "@/lib/services/agents/run-service";
import { loadCatalog } from "@/lib/services/analyst/tools";
import { PageHeader } from "@/components/common/page-header";
import { AgentsWorkspace } from "@/components/agents/agents-workspace";
import { isUuid } from "@/lib/validation/ids";

export const dynamic = "force-dynamic";
export const metadata = { title: "Multi-Agent Intelligence" };

const EXAMPLES = ["What should I sell this month?", "Which products should I avoid?", "What should I investigate today?", "Which products have good margins but unacceptable risk?", "How is my store doing?"];

export default async function AgentsPage({ searchParams }: { searchParams: Promise<{ run?: string; product?: string; objective?: string }> }) {
  const user = await requireUser();
  const { run, product, objective } = await searchParams;
  const db = await getDb();
  const [runs, stored, catalog] = await Promise.all([
    listRuns(user.id, db, 30),
    run && isUuid(run) ? getRun(user.id, run, db) : Promise.resolve(null),
    product && isUuid(product) ? loadCatalog(db, user.id, new Date()) : Promise.resolve(null),
  ]);
  const ctx = product && catalog ? (catalog.products.find((p) => p.productId === product) ?? null) : null;
  return (
    <div className="space-y-2">
      <PageHeader
        eyebrow="Intelligence · Multi-agent"
        title="Multi-Agent Intelligence"
        description="ARBITRA CORE coordinates specialist agents over your own Arbitra evidence: it picks only the agents an objective needs, has the Evidence Auditor check every claim, resolves disagreements by evidence quality and gives one grounded verdict. Read-only and deterministic — no paid AI service."
      />
      <AgentsWorkspace
        key={stored?.run.id ?? ctx?.productId ?? "new"}
        runs={runs.map((r) => ({ id: r.id, objective: r.objective, verdictLabel: r.verdictLabel, status: r.status, auditStatus: r.auditStatus, agentsInvoked: r.agentsInvoked, createdAt: r.createdAt }))}
        initialRun={stored ? { id: stored.run.id, result: stored.result } : null}
        contextProduct={ctx ? { productId: ctx.productId, title: ctx.title } : null}
        examples={EXAMPLES}
        initialObjective={typeof objective === "string" ? objective.slice(0, 1000) : ""}
      />
    </div>
  );
}
