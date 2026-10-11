import { createHash } from "node:crypto";
import { ObsidianError, type ObsidianClient } from "./client";
export const marker = "<!-- arbitra:managed:v1 -->";
export function newNote(content: string) { return `# Arbitra Managed Data\n${marker}\n${content}\n\n# Personal Workspace\nUser writing below is USER KNOWLEDGE, not verified marketplace evidence.\n\n## My Notes\n\n## Questions / Follow-up\n`; }
export function personalWriting(note: string): string { return note.split(/^# Personal Workspace\s*$/m).slice(1).join("# Personal Workspace").trim(); }
export function managedVersion(note: string): string {
  const heads = [...note.matchAll(/^# Arbitra Managed Data\s*$/gm)];
  if (heads.length !== 1 || !note.includes(marker)) throw new ObsidianError("CONFLICT", "This note is not an Arbitra-managed note. Existing writing was preserved.");
  const start = heads[0].index! + heads[0][0].length;
  const section = note.slice(start).split(/^# /m)[0];
  // Never risk deleting personal sections that were moved inside the managed heading.
  if (!section.includes(marker) || /^#{1,6}\s+(My Notes|Questions\s*\/\s*Follow-up)\b/im.test(section) || !/^# Personal Workspace\s*$/m.test(note)) throw new ObsidianError("CONFLICT", "Personal sections have moved. Restore the Personal Workspace heading before syncing; nothing was overwritten.");
  // markdown-patch 2 uses the first six hex digits of the whole-document SHA-256.
  return createHash("sha256").update(note).digest("hex").slice(0, 6);
}
const locks = new Map<string, Promise<unknown>>();
export async function serialNote<T>(path: string, action: () => Promise<T>): Promise<T> {
  const prior = locks.get(path) ?? Promise.resolve();
  const next = prior.catch(() => {}).then(action); locks.set(path, next);
  try { return await next; } finally { if (locks.get(path) === next) locks.delete(path); }
}
export async function syncManaged(client: ObsidianClient, path: string, content: string): Promise<"created" | "updated"> {
  return serialNote(path, async () => {
    let existing: string;
    try { existing = await client.read(path); } catch (e) {
      if (!(e instanceof ObsidianError) || e.code !== "NOT_FOUND") throw e;
      await client.create(path, newNote(content)); return "created";
    }
    const version = managedVersion(existing);
    await client.updateManaged(path, `${marker}\n${content}\n`, version);
    return "updated";
  });
}
