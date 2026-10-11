import { z } from "zod";
import { apiRoute, readJson } from "@/lib/api/handler";
import { initialiseVault, readVaultNote, searchVaultNotes, syncVaultNote, vaultStatus } from "@/lib/obsidian/service";
import { NOTE_KINDS } from "@/lib/obsidian/types";
import { AppError } from "@/lib/api/errors";
import { burstLimit } from "@/lib/security/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("check") }).strict(), z.object({ action: z.literal("initialise") }).strict(),
  z.object({ action: z.literal("sync"), kind: z.enum(Object.keys(NOTE_KINDS) as [keyof typeof NOTE_KINDS, ...Array<keyof typeof NOTE_KINDS>]), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("read"), path: z.string().min(1).max(512) }).strict(),
  z.object({ action: z.literal("search"), query: z.string().trim().min(2).max(200) }).strict(),
]);
export const GET = apiRoute(async ({ user }) => vaultStatus(user.id));
export const POST = apiRoute(async ({ req, user }) => {
  if (!burstLimit(`obsidian:${user.id}`, 30, 0.5)) throw new AppError("RATE_LIMITED", "Please wait before making more vault requests.");
  const body = bodySchema.parse(await readJson(req));
  switch (body.action) {
    case "check": return vaultStatus(user.id);
    case "initialise": return initialiseVault(user.id);
    case "sync": return syncVaultNote(user.id, body.kind, body.id);
    case "read": return readVaultNote(user.id, body.path);
    case "search": return { notes: await searchVaultNotes(user.id, body.query) };
  }
});
