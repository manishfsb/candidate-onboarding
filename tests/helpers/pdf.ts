import { deflateSync } from "node:zlib";

const safe = (text: string) => text.replace(/[^\x20-\x7e]/g, "-").replace(/[\\()]/g, "\\$&");

/** Drawing steps for lines of text. `style` comes first, for example "1 1 1 rg" for white. */
export const textAt = (y: number, lines: string[], style = "0 g", size = 10, x = 50) =>
  `q ${style} BT /F1 ${size} Tf ${size + 4} TL ${x} ${y} Td\n${lines.map((line) => `(${safe(line)}) Tj T*`).join("\n")}\nET Q`;

/** Makes a one-page PDF (595 by 842) from drawing steps. `extra` adds to the page's resources, `objects` are numbered from 6. */
export function drawnPdf(drawing: string, { compress = false, extra = "", objects = [] as string[] } = {}): Buffer {
  const data = compress ? deflateSync(Buffer.from(drawing, "latin1")).toString("latin1") : drawing;
  const all = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> ${extra} >> >>`,
    `<< /Length ${data.length} ${compress ? "/Filter /FlateDecode " : ""}>>\nstream\n${data}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...objects,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = all.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${all.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
