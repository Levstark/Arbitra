import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RunView } from "@/components/agents/run-view";
import { EVIDENCE_AUDITOR } from "@/lib/agents/auditor";
import { orchestrate } from "@/lib/agents/orchestrator";
import { defineRegistry } from "@/lib/agents/registry";
import { SPECIALIST_DEFINITIONS } from "@/lib/agents/specialists";
import { data, dossier, noSoldData, plan, PID } from "./agents-fixtures";

/** The multi-agent run UI renders verdict, agents that ran, agents not invoked, disagreements, audit and evidence cleanly. */

const render = (el: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, el));
const BAD = /\bNaN\b|\bundefined\b|Infinity|\[object Object\]|Invalid Date/;
const run = (q: string, ds = [dossier()], registry?: Parameters<typeof orchestrate>[0]["registry"]) => orchestrate({ objective: q, plan: plan(q, ds), data: data(ds), registry });

describe("RunView", () => {
  it("shows the core verdict, only the agents that ran, the agents not invoked and the audit", async () => {
    const r = await run("Should I sell the quiet pet fountain?");
    const html = render(createElement(RunView, { run: r }));
    expect(html).not.toMatch(BAD);
    expect(html).toContain('data-testid="core-verdict"');
    expect(html).toContain(">SELL<"); // one decision vocabulary (query-level research → SELL, moderate evidence)
    expect((html.match(/data-testid="agent-card"/g) ?? []).length).toBe(r.results.length);
    for (const s of r.skipped) expect(html).not.toContain(`data-testid="agent-card" data-role="${s.role}"`);
    expect(html).toContain("NOT INVOKED");
    expect(html).toContain('data-testid="audit-panel" data-status="PASS"');
    expect(html).toContain('data-testid="evidence-card"');
    expect(html).toContain("agents never act");
    expect(html).toContain("no hidden reasoning is stored");
  });

  it("renders disagreements, a decisive auditor block and failed agents honestly", async () => {
    const d = noSoldData();
    const low = { ...d, evidence: { ...d.evidence!, supplier: { ...d.evidence!.supplier!, stockStatus: "low_stock" as const } } };
    const broken = defineRegistry([...Object.values(SPECIALIST_DEFINITIONS).map((x) => (x.role === "MARKET_ANALYST" ? { ...x, run: () => { throw new Error("market engine offline"); } } : x)), EVIDENCE_AUDITOR]);
    const r = await run("Should I sell the quiet pet fountain?", [low], broken);
    const html = render(createElement(RunView, { run: r }));
    expect(html).not.toMatch(BAD);
    expect(html).toContain("RESEARCH REQUIRED");
    expect(html).toContain('data-testid="disagreements"');
    expect(html).toContain('data-status="BLOCK"');
    expect(html).toContain("DEMAND_EVIDENCE_INCOMPLETE");
    expect(html).toContain('data-role="MARKET_ANALYST" data-status="failed"');
    expect(html).toContain("market engine offline");
    expect(html).toContain("partial");
  });

  it("renders a portfolio ranking and the wave structure", async () => {
    const r = await run("What should I sell this month?", [dossier(), dossier({ productId: PID.bed, title: "Orthopaedic Dog Bed", opportunity: { score: 66, summary: "Good" } })]);
    const html = render(createElement(RunView, { run: r }));
    expect(html).not.toMatch(BAD);
    expect(html).toContain("Wave 1");
    expect(html).toContain("Wave 2");
    expect(html).toContain("Wave 3");
    if (r.core.ranking.length > 1) expect(html).toContain('data-testid="core-ranking"');
  });
});
