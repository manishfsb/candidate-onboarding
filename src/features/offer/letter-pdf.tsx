import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { Document, Font, Image, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { namedFile } from "@/lib/adapters/messages";
import { ACCEPTANCE, signedOn } from "./config";
import { HEADINGS, splitLead, type Region } from "./letter";

const logo = readFileSync(path.join(process.cwd(), "src/features/portal/email-assets/logomark.png"));

// Never add hyphens to the words of a letter. Only text too long for a line is split.
Font.registerHyphenationCallback((word) => (word.length > 60 ? word.match(/.{1,30}/gu)! : [word]));

export type Letter = { text: string; candidate: string; region: Region; signature?: { name: string; at: Date }; record?: { ip: string; hash: string } };

const s = StyleSheet.create({
  page: { paddingTop: 64, paddingBottom: 72, paddingHorizontal: 72, fontFamily: "Times-Roman", fontSize: 11.5, lineHeight: 1.4, color: "#1b2333" },
  logo: { flexDirection: "row", alignItems: "center", marginBottom: 26 },
  mark: { width: 27, height: 26, marginRight: 7 },
  brand: { fontFamily: "Helvetica-Bold", fontSize: 20, lineHeight: 1, color: "#171631" },
  block: { marginBottom: 10 },
  heading: { fontFamily: "Times-Bold", fontSize: 12.5, marginTop: 6, marginBottom: 6 },
  lead: { textDecoration: "underline" },
  signature: { marginTop: 24, flexDirection: "row", justifyContent: "space-between" },
  signer: { width: 260 },
  date: { width: 180 },
  dated: { fontSize: 11, height: 32, paddingTop: 12, paddingHorizontal: 4 },
  accepted: { marginTop: 14, flexDirection: "row", fontSize: 9.5 },
  box: { width: 11, height: 11, marginTop: 1, marginRight: 7 },
  name: { fontFamily: "Times-Italic", fontSize: 22, lineHeight: 1.2, height: 32, paddingHorizontal: 4 },
  line: { borderTopWidth: 0.75, borderTopColor: "#6b7689", paddingTop: 5, fontSize: 9.5 },
  hash: { marginTop: 14, fontFamily: "Courier", fontSize: 7.5, color: "#53627b" },
  footer: { position: "absolute", bottom: 32, fontSize: 9, lineHeight: 1.2, color: "#53627b" },
  person: { left: 72, width: 340 },
  number: { position: "absolute", right: 72, width: 90, fontSize: 9, lineHeight: 1.2, color: "#53627b", textAlign: "right" },
});

function Block({ text }: { text: string }) {
  const [lead, rest] = splitLead(text);
  return <Text style={s.block}>{lead && <Text style={s.lead}>{lead}</Text>}{rest}</Text>;
}

/** Keeps a heading with the paragraph after it. The manager's own terms can fill a page, so those may split. */
function sections(blocks: string[]) {
  const parts: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (!HEADINGS.includes(blocks[i])) parts.push(<Block key={i} text={blocks[i]}/>);
    else {
      parts.push(<View key={i} wrap={blocks[i] === "Additional terms"}>
        <Text style={s.heading} minPresenceAhead={48}>{blocks[i]}</Text><Block text={blocks[i + 1]}/>
      </View>);
      i++;
    }
  }
  return parts;
}

/** Same words as the saved text. Only the logo, page numbers and signature are added. */
export function letterPdf({ text, candidate, region, signature, record }: Letter): Promise<Buffer> {
  const blocks = text.split("\n\n");
  return renderToBuffer(
    <Document title={`Offer letter for ${candidate}`} author="Niural" language="en">
      <Page size={region === "us" ? "LETTER" : "A4"} style={s.page}>
        <Text style={[s.footer, s.person]} fixed>Offer letter · {candidate}</Text>
        {/* Placed from the top: the library makes this text taller when it fills in the number, so "bottom" would move it off the page. */}
        <Text style={[s.number, { top: (region === "us" ? 792 : 841.89) - 42.8 }]} fixed render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}/>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- a PDF image has no alt text */}
        <View style={s.logo}><Image src={logo} style={s.mark}/><Text style={s.brand}>Niural</Text></View>
        {sections(blocks.slice(0, -1))}
        <View wrap={false}>
          <Block text={blocks[blocks.length - 1]}/>
          <View style={s.signature} id="signature">
            <View style={s.signer}><Text style={s.name}>{signature?.name ?? " "}</Text><Text style={s.line}>Candidate signature</Text></View>
            <View style={s.date}><Text style={s.dated}>{signature ? signedOn(signature.at) : " "}</Text><Text style={s.line}>Date signed</Text></View>
          </View>
          <View style={s.accepted}>
            <Svg style={s.box} viewBox="0 0 11 11">
              <Path d="M0.5 0.5h10v10h-10z" stroke="#53627b" strokeWidth={0.8} fill="none"/>
              {signature && <Path d="M2.5 5.6l2.2 2.4 3.9-5" stroke="#2d51c8" strokeWidth={1.5} fill="none"/>}
            </Svg>
            <Text style={{ flex: 1 }}>{ACCEPTANCE}</Text>
          </View>
          {record && <Text style={s.hash}>{`Signed from IP address: ${record.ip}\nLetter fingerprint (SHA-256): ${record.hash}`}</Text>}
        </View>
      </Page>
    </Document>,
  );
}

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

export const pdfName = (candidate: string) => `Offer letter - ${candidate}.pdf`;

/** Shows the letter in the browser, or saves it when the address has `download=1`. Each route checks access before calling this. */
export async function letterResponse(request: Request, letter: Letter | null): Promise<Response> {
  if (!letter) return new Response("This letter is not available.", { status: 404, headers });
  try {
    const kind = new URL(request.url).searchParams.has("download") ? "attachment" : "inline";
    return new Response(new Uint8Array(await letterPdf(letter)), {
      headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": namedFile(kind, pdfName(letter.candidate)) },
    });
  } catch {
    return new Response("The PDF could not be created. Please try again.", { status: 500, headers });
  }
}
