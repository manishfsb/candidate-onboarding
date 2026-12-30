import { inflateRawSync, inflateSync } from "node:zlib";
import JSZip from "jszip";
import mammoth from "mammoth";
import { readStoredFile } from "@/lib/adapters/storage";
import { config } from "@/lib/config";
import { ScreeningError } from "./errors";
import type { HiddenText } from "./hidden";
import { findHiddenInDocx, unescapeXml } from "./hidden-docx";
import { findHiddenInPdf } from "./hidden-pdf";

/**
 * Claude sees each PDF page as a picture and as text, so columns, sidebars and scans work.
 * DOCX files are turned into text first. `links` are the targets of clickable links, which often
 * hide behind words such as "My code" and are lost in the text. `hidden` is text that a reader cannot
 * see. It is already taken out of the rest, unless it says otherwise.
 */
export type Resume = ({ kind: "pdf"; pdf: Buffer } | { kind: "text"; text: string }) & { links?: string[]; hidden?: HiddenText };

const MAX_CHARACTERS = 60_000;
const MAX_LINKS = 30;
const MAX_PAGES = 30;
const MAX_UNPACKED_BYTES = 100_000_000;

export async function readResume(key: string, mime: string): Promise<Resume> {
  let content: Buffer;
  try {
    content = await readStoredFile(key);
  } catch (cause) {
    throw new ScreeningError("The resume file could not be opened.", { cause });
  }
  return parseResume(content, mime);
}

/** The real type, from the first bytes. File names and browser labels are often wrong. */
function detect(content: Buffer): "pdf" | "zip" | "image" | "old-word" | null {
  if (content.subarray(0, 1024).includes("%PDF-")) return "pdf";
  const hex = content.subarray(0, 12).toString("hex");
  if (hex.startsWith("504b0304")) return "zip";
  if (hex.startsWith("d0cf11e0")) return "old-word";
  // JPEG, PNG, GIF, WebP, TIFF, and HEIC from iPhones.
  if (/^(ffd8ff|89504e47|47494638|52494646.{8}57454250|49492a00|4d4d002a|.{8}66747970)/.test(hex)) return "image";
  return null;
}

export async function parseResume(content: Buffer, mime: string): Promise<Resume> {
  if (!content.length) throw new ScreeningError("The resume file is empty.");
  const type = detect(content);
  if (type === "pdf") return readPdf(content);
  if (type === "zip") return readDocx(content);
  if (type === "image")
    throw new ScreeningError("The resume is a picture, not a document. Ask the candidate to save it as a PDF.");
  if (type === "old-word")
    throw new ScreeningError("The resume is an old Word file or is password protected. Ask the candidate for a PDF or DOCX.");
  const expected = config.resume.types[mime];
  if (expected) throw new ScreeningError(`The resume is not a valid ${expected.toUpperCase()} file. Ask the candidate for a new file.`);
  throw new ScreeningError("The resume must be a PDF or DOCX file.");
}

/** Looks for hidden text. A file that cannot be checked is still screened, like one without any. */
async function check<T>(find: () => T | null | Promise<T | null>): Promise<T | null> {
  try {
    return await find();
  } catch (error) {
    console.error(`The check for hidden text failed: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

/** The Word file without its hidden text. */
async function withoutHidden(content: Buffer, entries: ZipEntry[]) {
  const read = (pattern: RegExp) => entries.filter((entry) => pattern.test(entry.name)).slice(0, 14).map((entry) => [entry.name, entry.read()]);
  const parts = Object.fromEntries(read(/^word\/(document|header\d*|footer\d*)\.xml$/)) as Record<string, string>;
  const found = findHiddenInDocx(parts, read(/^word\/styles\.xml$/)[0]?.[1] ?? "");
  if (!found) return null;
  const zip = await JSZip.loadAsync(content);
  for (const [name, xml] of Object.entries(found.cleaned)) zip.file(name, xml);
  return { content: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), hidden: { quotes: found.quotes, removed: true } };
}

async function readDocx(content: Buffer): Promise<Resume> {
  let entries = zipEntries(content);
  if (entries.reduce((sum, entry) => sum + entry.size, 0) > MAX_UNPACKED_BYTES) throw new ScreeningError("The resume file is too large to open.");
  const clean = await check(() => withoutHidden(content, entries));
  if (clean) {
    content = clean.content;
    entries = zipEntries(content);
  }
  let text: string;
  let html: string;
  try {
    const noImages = mammoth.images.imgElement(async () => ({ src: "" }));
    [text, html] = await Promise.all([
      mammoth.extractRawText({ buffer: content }).then((r) => r.value.trim()),
      mammoth.convertToHtml({ buffer: content }, { convertImage: noImages }).then((r) => r.value),
    ]);
  } catch (cause) {
    throw new ScreeningError("The resume is not a valid Word file. Ask the candidate for a new file.", { cause });
  }
  if (!text)
    throw new ScreeningError(
      html.includes("<img")
        ? "The resume contains only a picture. Ask the candidate to save it as a PDF."
        : "The resume has no readable text. Ask the candidate for a new file.",
    );
  const extra = headersAndFooters(entries);
  if (extra.text) text = `${extra.text}\n\n${text}`;
  if (text.length > MAX_CHARACTERS) throw new ScreeningError("The resume is too long to be screened.");
  const links = [...html.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  return { kind: "text", text, links: unique([...extra.links, ...links]), hidden: clean?.hidden };
}

const unique = (links: string[]) => [...new Set(links)].slice(0, MAX_LINKS);

/** The PDF's readable parts. Many tools compress them, so those blocks are opened, up to a total size. */
function pdfParts(pdf: Buffer): string[] {
  const raw = pdf.toString("latin1");
  const parts = [raw];
  let room = 20_000_000;
  for (const match of raw.matchAll(/\/Type\s*\/ObjStm[\s\S]{0,300}?stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0 || room <= 0) break;
    try {
      const part = inflateSync(pdf.subarray(start, end), { maxOutputLength: Math.min(room, 5_000_000) });
      room -= part.length;
      parts.push(part.toString("latin1"));
    } catch {
      room -= 1_000_000; // Damaged, encrypted or too large. The resume can still be read without its links.
    }
  }
  return parts;
}

async function readPdf(pdf: Buffer): Promise<Resume> {
  const parts = pdfParts(pdf);
  const pages = parts.reduce((sum, part) => sum + (part.match(/\/Type\s*\/Page\b/g)?.length ?? 0), 0);
  if (pages > MAX_PAGES) throw new ScreeningError(`The resume is too long to be screened (${pages} pages).`);
  const links = parts.flatMap((part) =>
    [...part.matchAll(/\/URI\s*\(((?:\\.|[^\\)]){1,500})\)/g)].map((m) => m[1].replace(/\\(.)/g, "$1")),
  );
  const clean = await check(() => findHiddenInPdf(pdf));
  return { kind: "pdf", pdf: clean?.pdf ?? pdf, links: unique(links.filter((link) => /^https?:\/\//i.test(link))), hidden: clean?.hidden };
}

interface ZipEntry {
  name: string;
  size: number;
  read: () => string;
}

/** Lists the files in a zip without opening them. */
function zipEntries(zip: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  for (let at = zip.indexOf("PK\x01\x02"); at >= 0 && at + 46 <= zip.length; at = zip.indexOf("PK\x01\x02", at + 4)) {
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const start = zip.readUInt32LE(at + 42);
    entries.push({
      name: zip.toString("utf8", at + 46, at + 46 + zip.readUInt16LE(at + 28)),
      size: zip.readUInt32LE(at + 24),
      read: () => {
        const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
        const data = zip.subarray(from, from + packed);
        return (method === 0 ? data : inflateRawSync(data, { maxOutputLength: 10_000_000 })).toString("utf8");
      },
    });
  }
  return entries;
}

/** Page headers and footers. mammoth skips them, but many templates put contact links there. */
function headersAndFooters(entries: ZipEntry[]): { text: string; links: string[] } {
  const read = (pattern: RegExp) =>
    entries.filter((entry) => pattern.test(entry.name)).slice(0, 12).flatMap((entry) => {
      try {
        return [entry.read()];
      } catch {
        return []; // The main text can still be read.
      }
    });
  const lines = read(/^word\/(header|footer)\d*\.xml$/).flatMap((xml) =>
    xml.split("</w:p>").map((paragraph) =>
      unescapeXml([...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("")).trim(),
    ),
  );
  const links = read(/^word\/_rels\/(header|footer)\d*\.xml\.rels$/).flatMap((xml) =>
    [...xml.matchAll(/Target="(https?:[^"]+)"/g)].map((m) => unescapeXml(m[1])),
  );
  return { text: [...new Set(lines.filter(Boolean))].join("\n"), links };
}
