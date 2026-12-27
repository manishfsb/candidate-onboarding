import { readFileSync } from "node:fs";
import path from "node:path";

const assets = path.join(process.cwd(), "src/features/portal/email-assets");
/** Sent inside each email, so mail apps show them without loading anything from the web. */
export const letterheadPngs = {
  "wave-left": readFileSync(path.join(assets, "wave-left.png")),
  "wave-right": readFileSync(path.join(assets, "wave-right.png")),
  logomark: readFileSync(path.join(assets, "logomark.png")),
};

const wave = (side: "left" | "right") =>
  `<td style="padding:0;font-size:0;line-height:0"><img src="cid:wave-${side}@portal.local" alt="" width="100%" height="120" style="display:block;width:100%;height:clamp(92px,16vw,120px)"></td>`;

const header = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f1ff"
  style="width:100%;table-layout:fixed;border-collapse:collapse;background-color:#f4f1ff">
  <tr>
    ${wave("left")}
    <td width="158" align="center" valign="middle" style="width:158px;padding:0;white-space:nowrap">
      <img src="cid:logomark@portal.local" alt="" width="45" height="43" style="vertical-align:middle;margin-right:10px"><span style="vertical-align:middle;font:bold 38px/1 Arial,Helvetica,sans-serif;letter-spacing:-1.7px;color:#171631">Niural</span>
    </td>
    ${wave("right")}
  </tr>
</table>`;

const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** For emails written as plain text only. Keeps the paragraphs and line breaks, and makes web addresses clickable. */
const fromText = (text: string) => text.split(/\n{2,}/).map((paragraph) =>
  `<p style="margin:0 0 16px">${escapeText(paragraph).replaceAll("\n", "<br>").replace(/https?:\/\/[^\s<]+/g, '<a href="$&">$&</a>')}</p>`).join("");

/** Puts the Niural header above an email. */
export const withLetterhead = (text: string, html = fromText(text)) =>
  `<div style="width:100%;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#171631">${header}<div style="padding-top:24px">${html}</div></div>`;
