import { crc32, inflateRawSync } from "node:zlib";
import { config } from "@/lib/config";

const { maxBytes, types } = config.resume;
export const sizeError = `Choose a resume no larger than ${maxBytes / 1024 ** 2} MB.`;

function isPdf(bytes: Buffer) {
  if (!/^%PDF-(1\.[0-7]|2\.0)\s/.test(bytes.toString("latin1", 0, 10))) return false;
  const end = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(bytes.subarray(-1024).toString("latin1"));
  if (!end) return false;
  const offset = Number(end[1]);
  if (offset <= 0 || offset >= bytes.length) return false;

  // PDFs use either a traditional cross-reference table or a stream in an object.
  const xref = bytes.toString("latin1", offset, offset + 1024);
  return /\d+\s+\d+\s+obj\b/.test(bytes.toString("latin1", 0, 1024)) &&
    (/^xref\s+\d+\s+\d+\s/.test(xref) || /^\d+\s+\d+\s+obj\s*<<[^]*?\/Type\s*\/XRef\b/.test(xref));
}

// Read only the two required XML parts, never extract the archive to disk.
function isDocx(bytes: Buffer) {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
  const end = bytes.lastIndexOf("PK\x05\x06", bytes.length - 22, "latin1");
  if (end < 0 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) return false;
  let cursor = bytes.readUInt32LE(end + 16);
  if (cursor + bytes.readUInt32LE(end + 12) !== end) return false;

  const parts = new Map<string, string>();
  const count = bytes.readUInt16LE(end + 10);
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) return false;
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const name = bytes.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    const entry = cursor;
    cursor += 46 + nameLength + bytes.readUInt16LE(entry + 30) + bytes.readUInt16LE(entry + 32);
    if (name !== "[Content_Types].xml" && name !== "word/document.xml") continue;

    const local = bytes.readUInt32LE(entry + 42);
    const method = bytes.readUInt16LE(entry + 10);
    const size = bytes.readUInt32LE(entry + 24);
    if (parts.has(name) || !size || size > maxBytes || (method !== 0 && method !== 8)) return false;
    if (local + 30 > entry || bytes.readUInt32LE(local) !== 0x04034b50 ||
        bytes.readUInt16LE(local + 8) !== method || bytes.readUInt16LE(local + 6) & 1 ||
        bytes.toString("utf8", local + 30, local + 30 + bytes.readUInt16LE(local + 26)) !== name) return false;

    const start = local + 30 + nameLength + bytes.readUInt16LE(local + 28);
    const stop = start + bytes.readUInt32LE(entry + 20);
    if (stop > entry) return false;
    const data = bytes.subarray(start, stop);
    const xml = method === 8 ? inflateRawSync(data, { maxOutputLength: size }) : data;
    if (xml.length !== size || crc32(xml) !== bytes.readUInt32LE(entry + 16)) return false;
    parts.set(name, xml.toString("utf8"));
  }

  const document = parts.get("word/document.xml") ?? "";
  const manifest = parts.get("[Content_Types].xml") ?? "";
  return cursor === end && manifest.includes("/word/document.xml") &&
    manifest.includes("application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml") &&
    /<w:document\b/.test(document) && /<w:body\b/.test(document) && document.includes("</w:document>");
}

export async function readResume(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size) return "Attach a non-empty PDF or DOCX resume.";
  if (file.size > maxBytes) return sizeError;
  if (/[\\/\p{Cc}]/u.test(file.name)) return "Rename your resume and try again.";
  const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
  const mime = Object.keys(types).find((key) => types[key] === extension);
  if (!mime || (file.type && file.type !== "application/octet-stream" && file.type !== mime)) {
    return "Choose a PDF or DOCX file that matches its extension.";
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (extension === "pdf" ? isPdf(bytes) : isDocx(bytes)) {
      return { bytes, mime, extension, filename: file.name };
    }
  } catch {
    // Invalid offsets or deflate data are file errors.
  }
  return "We couldn’t read this file. Export your resume as a PDF or DOCX and try again.";
}
