import { excelSerialToIso } from "./text";

/**
 * Minimal, dependency-free XLSX reader (first worksheet with data → rows of strings).
 *
 * XLSX is a ZIP of XML parts. We read the ZIP central directory, inflate the parts we
 * need (workbook, shared strings, styles, sheet) and parse the small, well-defined
 * SpreadsheetML subset that reports use. Date-formatted numeric cells become ISO dates.
 *
 * Inflation is injected so the same code runs in the browser (DecompressionStream) and in
 * Node tests (zlib) without bundling server modules into the client.
 */

export type Inflate = (compressed: Uint8Array) => Promise<Uint8Array>;

/** Browser inflate using the built-in DecompressionStream (no library needed). */
export const browserInflate: Inflate = async (compressed) => {
  const DS = (globalThis as unknown as { DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array> }).DecompressionStream;
  if (!DS) throw new Error("This browser can't read Excel files. Save the report as CSV and import that instead.");
  const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(new DS("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function readCentralDirectory(b: Uint8Array): ZipEntry[] {
  // End of central directory: signature 0x06054b50, within the last 64 KiB + 22 bytes
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a valid Excel (.xlsx) file.");
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const entries: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (u32(b, p) !== 0x02014b50) throw new Error("Corrupted Excel file (central directory).");
    const method = u16(b, p + 10);
    const compressedSize = u32(b, p + 20);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const localOffset = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, compressedSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readEntry(b: Uint8Array, e: ZipEntry, inflate: Inflate): Promise<string> {
  if (u32(b, e.localOffset) !== 0x04034b50) throw new Error("Corrupted Excel file (local header).");
  const nameLen = u16(b, e.localOffset + 26);
  const extraLen = u16(b, e.localOffset + 28);
  const start = e.localOffset + 30 + nameLen + extraLen;
  const data = b.subarray(start, start + e.compressedSize);
  const raw = e.method === 0 ? data : e.method === 8 ? await inflate(data) : null;
  if (!raw) throw new Error("Unsupported compression in Excel file.");
  return new TextDecoder().decode(raw);
}

// ---------------------------------------------------------------------------
// XML helpers (tiny subset — attributes and text of known elements)
// ---------------------------------------------------------------------------

export function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
}

/** All <t> text inside an element (handles rich text runs). */
function textOf(xml: string): string {
  let out = "";
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out += m[1] ? decodeXml(m[1]) : "";
  return out;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function dateStyleIndexes(stylesXml: string | null): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\s[^>]*\/?>/g)) {
    const id = Number(attr(m[0], "numFmtId"));
    const code = attr(m[0], "formatCode") ?? "";
    custom.set(id, code);
  }
  const xfs = stylesXml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/);
  if (!xfs) return out;
  let i = 0;
  for (const m of xfs[1].matchAll(/<xf\s[^>]*?(?:\/>|>)/g)) {
    const id = Number(attr(m[0], "numFmtId") ?? 0);
    const code = custom.get(id);
    const isDate = BUILTIN_DATE_FORMATS.has(id) || (code !== undefined && /(^|[^\\"])[dmyh]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"/g, "")));
    if (isDate) out.add(i);
    i++;
  }
  return out;
}

function colIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, "").toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSheet(xml: string, shared: string[], dateStyles: Set<number>, date1904: boolean): string[][] {
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tagAttrs = ` ${cm[1]}`;
      const ref = attr(tagAttrs, "r");
      const t = attr(tagAttrs, "t");
      const s = Number(attr(tagAttrs, "s") ?? -1);
      const inner = cm[2] ?? "";
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (t === "s") value = v !== undefined ? (shared[Number(v)] ?? "") : "";
      else if (t === "inlineStr") value = textOf(inner);
      else if (t === "str" || t === "e") value = v !== undefined ? decodeXml(v) : "";
      else if (t === "b") value = v === "1" ? "TRUE" : v === "0" ? "FALSE" : "";
      else if (t === "d") value = v ?? "";
      else if (v !== undefined) {
        const num = Number(v);
        value = dateStyles.has(s) && Number.isFinite(num) ? (excelSerialToIso(num, date1904) ?? v) : v;
      }
      const idx = ref ? colIndex(ref) : row.length;
      while (row.length < idx) row.push("");
      row[idx] = value.trim();
    }
    if (row.some((c) => c !== "")) rows.push(row);
  }
  return rows;
}

/** Read the first worksheet that contains data. */
export async function readXlsx(bytes: Uint8Array, inflate: Inflate = browserInflate): Promise<{ rows: string[][]; sheetName: string | null }> {
  const entries = readCentralDirectory(bytes);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ""), e]));
  const get = async (name: string) => {
    const e = byName.get(name);
    return e ? readEntry(bytes, e, inflate) : null;
  };
  const workbook = await get("xl/workbook.xml");
  if (!workbook) throw new Error("This doesn't look like an Excel workbook (no xl/workbook.xml).");
  const date1904 = /date1904="(1|true)"/.test(workbook);
  const rels = (await get("xl/_rels/workbook.xml.rels")) ?? "";
  const relTargets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\s[^>]*\/?>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) relTargets.set(id, target.replace(/^\/?(xl\/)?/, "xl/"));
  }
  const sheets = [...workbook.matchAll(/<sheet\s[^>]*\/?>/g)].map((m) => ({ name: attr(m[0], "name"), rid: attr(m[0], "r:id") }));
  const sharedXml = await get("xl/sharedStrings.xml");
  const shared = sharedXml ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1])) : [];
  const dateStyles = dateStyleIndexes(await get("xl/styles.xml"));
  const candidates = sheets.length ? sheets : [{ name: null, rid: null }];
  for (const sh of candidates) {
    const path = (sh.rid && relTargets.get(sh.rid)) || "xl/worksheets/sheet1.xml";
    const xml = await get(path);
    if (!xml) continue;
    const rows = parseSheet(xml, shared, dateStyles, date1904);
    if (rows.length) return { rows, sheetName: sh.name };
  }
  return { rows: [], sheetName: null };
}
