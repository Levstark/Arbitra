import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { encryptJson } from "@/lib/security/crypto";
import { AppError } from "@/lib/api/errors";
import { getProductDetail } from "@/lib/services/analysis-service";
import { getSellerIntelligence } from "@/lib/services/intelligence/intelligence-service";
import { buildDossiers } from "@/lib/services/analyst/dossier-service";
import { configuredVault, ObsidianClient, ObsidianError, redactVaultText, vaultClient } from "./client";
import { notePath, noteUri, ownsNotePath } from "./paths";
import { personalWriting, serialNote, syncManaged } from "./managed";
import { NOTE_KINDS, VAULT_FOLDERS, type NoteKind, type UserKnowledge, type VaultNote, type VaultStatus } from "./types";

async function lastSuccess(userId: string) {
  const db = await getDb();
  const [row] = await db.select({ at: schema.apiConnections.lastVerifiedAt }).from(schema.apiConnections).where(and(eq(schema.apiConnections.userId, userId), eq(schema.apiConnections.provider, "obsidian"))).limit(1);
  return row?.at?.toISOString() ?? null;
}
async function recordSuccess(userId: string) {
  const db = await getDb();
  const fields = { encryptedCredentials: encryptJson({ localOnly: true }), status: "ok", lastError: null, lastVerifiedAt: new Date(), updatedAt: new Date() };
  await db.insert(schema.apiConnections).values({ userId, provider: "obsidian", ...fields }).onConflictDoUpdate({ target: [schema.apiConnections.userId, schema.apiConnections.provider], set: fields });
}
export async function vaultStatus(userId: string): Promise<VaultStatus> {
  const config = configuredVault();
  const status: VaultStatus = { status: "NOT CONFIGURED", vaultName: redactVaultText(config?.vaultName ?? process.env.OBSIDIAN_VAULT_NAME ?? "Arbitra"), lastSuccessAt: null, message: "Optional local knowledge. Marketplace evidence remains separate." };
  try { status.lastSuccessAt = await lastSuccess(userId); } catch { /* Optional status persistence cannot block Settings. */ }
  if (!config) return status;
  try {
    await vaultClient().health(); status.status = "CONNECTED"; status.lastSuccessAt = new Date().toISOString();
    try { await recordSuccess(userId); } catch { /* No credentials or raw errors are logged. */ }
  } catch { status.status = "OFFLINE"; status.message = "Obsidian is unavailable. Analysis, listings and evidence-based AI Analyst remain available."; }
  return status;
}
export async function initialiseVault(userId: string) {
  const client = vaultClient(); await client.health();
  let created = 0; let preserved = 0;
  for (const folder of VAULT_FOLDERS) {
    const path = `${folder}/Arbitra Index.md`;
    await serialNote(path, async () => {
      try { await client.read(path); preserved++; } catch (e) {
        if (!(e instanceof ObsidianError) || e.code !== "NOT_FOUND") throw e;
        await client.create(path, `# ${folder}\n\nArbitra knowledge vault. Sync is intentional; nothing is sent automatically.\n\nAccount-specific notes appear in their account ID folders. Edit My Notes and Questions / Follow-up in those notes. Personal writing is USER KNOWLEDGE, not verified marketplace evidence.\n`); created++;
      }
    });
  }
  return { created, preserved, status: await vaultStatus(userId) };
}
const line = (value: unknown) => String(value ?? "UNAVAILABLE / RESEARCH REQUIRED").replace(/[\r\n]+/g, " ").replace(/[<>`\[\]#*]/g, "").slice(0, 2000);
const section = (title: string, data: unknown) => `## ${title}\n${data === null || data === undefined ? "UNAVAILABLE / RESEARCH REQUIRED" : "```json\n" + JSON.stringify(data, null, 2).replaceAll("`", "\\u0060").replaceAll("<", "\\u003c") + "\n```"}\n`;
export async function syncVaultNote(userId: string, kind: NoteKind, id: string) {
  const path = notePath(userId, kind, id);
  let content: string;
  if (kind === "seller") {
    const seller = await getSellerIntelligence(userId, id);
    if (!seller) throw new AppError("NOT_FOUND", "Seller is not part of your stored research.");
    content = `## Arbitra Snapshot\nArbitra seller ID: ${id}\n\n${section("Evidence", seller)}\n${section("Arbitra Analysis", "Stored seller research only. Missing facts remain unavailable; no live refresh was requested.")}`;
  } else {
    const detail = await getProductDetail(userId, id);
    if (!detail) throw new AppError("NOT_FOUND", "Product not found.");
    if (detail.product.isDemo || detail.result?.isDemo) throw new AppError("VALIDATION", "Only real research can be synced to your knowledge vault.");
    const { product, result } = detail;
    const { dossiers } = await buildDossiers(await getDb(), userId, { productIds: [id], now: new Date() });
    const d = dossiers[0];
    content = `## Arbitra Snapshot\nTitle: ${line(product.title)}\n\nArbitra ID: ${id}\n\nNote type: ${kind}\n\nASIN / product ID: ${line(result?.product.asin ?? product.asin ?? product.sourceProductId)}\n\nSource URL: ${line(product.sourceUrl)}\n\nBrand: ${line(result?.product.brand ?? product.brand)}\n\nCategory: ${line(product.category)}\n\nAnalysed at: ${line(result?.calculatedAt)}\n\nMissing values are UNAVAILABLE / RESEARCH REQUIRED. Imported query research is not exact-product sales. Scores and profit are derived estimates with the stated assumptions.\n\n`;
    content += section("Captured Price & Confidence", { price: result?.product.price ?? null, currency: result?.product.currency ?? null, confidence: d?.intelConfidence ?? result?.dataConfidence ?? null });
    content += section("Evidence", { sources: result?.sources ?? [], imported: d?.evidence ?? null, importedApplied: d?.importedApplied ?? false, importedNote: d?.importedNote ?? null, capture: result?.product.source ?? null });
    content += section("Demand", d ? { salesEvidence: d.salesEvidence, score: d.scores.demand, historicalSalesUnavailable: d.historicalSalesUnavailable } : null);
    content += section("Competition", d ? { market: d.market, score: d.scores.competition } : null);
    content += section("Profitability", d?.profit ?? null);
    content += section("Risk", d ? { checks: d.productRisks, score: d.scores.risk, concerns: d.classification?.concerns, risks: result?.risks } : null);
    content += section("Arbitra Analysis", d ? { classification: d.classification, opportunity: d.opportunity, reasoning: result?.why, limitations: result?.notes } : null);
    if (kind === "supplier") content += section("Supplier", { sourceUrl: product.sourceUrl, capturedProduct: result?.product ?? null, importedSupplier: d?.evidence?.supplier ?? null });
    if (kind === "competitors") content += section("Competitor Research", result?.listings.map(l => ({ role: l.role, match: l.match, listing: l.listing, sales: l.sales })) ?? null);
    if (kind === "product_research") content += section("Product Research", d?.evidence?.research ?? null);
    if (kind === "market_research") content += section("Market & Seasonal Research", { seasonalContext: d?.seasonal ?? null, market: d?.market ?? null, limitation: "Seasonal calendar relevance is context, not observed marketplace demand." });
  }
  content = redactVaultText(content);
  if (Buffer.byteLength(content) > 500_000) throw new AppError("VALIDATION", "This research note exceeds the safe sync size. Reduce the research selection.");
  const action = await syncManaged(vaultClient(), path, content);
  try { await recordSuccess(userId); } catch { /* Note was saved; do not report it as failed. */ }
  return { action, path, uri: noteUri(configuredVault()!.vaultName, path) };
}
export async function readVaultNote(userId: string, path: string, client = vaultClient()): Promise<VaultNote> {
  if (!ownsNotePath(userId, path)) throw new AppError("NOT_FOUND", "Note not found in your Arbitra workspace.");
  const content = redactVaultText(await client.read(path));
  return { path, content, uri: noteUri(configuredVault()!.vaultName, path), label: "USER KNOWLEDGE" };
}
export async function searchVaultNotes(userId: string, query: string, client = vaultClient()) {
  const paths = await client.search(query);
  return paths.filter(path => ownsNotePath(userId, path)).slice(0, 12).map(path => ({ path, uri: noteUri(configuredVault()!.vaultName, path), label: "USER KNOWLEDGE" as const }));
}
/** Runs after grounded reasoning. Personal text never enters the evidence pool or an LLM prompt. */
export async function analystKnowledge(userId: string, question: string, productIds: string[] = []): Promise<UserKnowledge | undefined> {
  const config = configuredVault();
  if (!config) return undefined;
  const client = new ObsidianClient({ ...config, timeoutMs: 1500 });
  const base: UserKnowledge = { status: "CONNECTED", label: "USER KNOWLEDGE", notes: [], message: "Personal Obsidian writing is unverified context. It does not change evidence, marketplace metrics, scores or verdicts." };
  try {
    await client.health();
    const query = question.match(/[“"]([^”"]{2,200})[”"]/)?.[1] ?? question.replace(/\b(search|obsidian|notes?|my|knowledge|for|read|find|in|the|about|please)\b/gi, " ").trim().slice(0, 160);
    const paths = productIds.slice(0, 2).flatMap(id => Object.keys(NOTE_KINDS).filter(k => k !== "seller").map(k => notePath(userId, k as NoteKind, id)));
    if (query) paths.push(...(await searchVaultNotes(userId, query, client)).map(n => n.path));
    const found = await Promise.all([...new Set(paths)].slice(0, 12).map(async path => {
      try {
        const note = await readVaultNote(userId, path, client);
        const personal = personalWriting(note.content);
        return personal.replace(/User writing below[^\n]*|## My Notes|## Questions \/ Follow-up/g, "").trim() ? { ...note, content: personal.slice(0, 4000) } : null;
      } catch (e) { if (e instanceof ObsidianError && e.code === "NOT_FOUND") return null; throw e; }
    }));
    base.notes = found.filter((note): note is VaultNote => note !== null).slice(0, 5);
  } catch { base.status = "OFFLINE"; base.notes = []; base.message = "Obsidian is OFFLINE. This answer still uses Arbitra's stored evidence."; }
  return base;
}
