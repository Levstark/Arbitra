import { NOTE_KINDS, type NoteKind } from "./types";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** No percent escapes, dot segments, control characters, hidden files or URL syntax. */
export function encodeNotePath(path: string): string {
  if (path.length > 512 || !path.endsWith(".md") || path.split("/").some(p => !p || p.startsWith(".") || p.trim() !== p || /[\\%?#:\x00-\x1f\x7f]/.test(p))) throw new Error("Invalid note path");
  return path.split("/").map(encodeURIComponent).join("/");
}
export function notePath(userId: string, kind: NoteKind, id: string): string {
  if (!uuid.test(userId) || !uuid.test(id) || !Object.hasOwn(NOTE_KINDS, kind)) throw new Error("Invalid note identity");
  return `${NOTE_KINDS[kind]}/${userId.toLowerCase()}/${id.toLowerCase()}.md`;
}
export function ownsNotePath(userId: string, path: string): boolean {
  try { encodeNotePath(path); } catch { return false; }
  const [folder, owner, file, extra] = path.split("/");
  return !extra && uuid.test(userId) && owner === userId.toLowerCase() && Object.values(NOTE_KINDS).some(v => v === folder) && uuid.test(file?.slice(0, -3) ?? "");
}
export const noteUri = (vault: string, path: string) => `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path)}`;
