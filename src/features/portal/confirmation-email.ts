import { readFileSync } from "node:fs";
import path from "node:path";

const assets = path.join(process.cwd(), "src/features/portal/email-assets");
const inlinePngs = {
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

function escapeText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function confirmationEmail(fullName: string, jobTitle: string) {
  const [firstName] = fullName.trim().split(/\s+/, 1);
  const greeting = `Hi ${firstName},`;
  const thanks = "Thank you for applying to Niural. There are a lot of great companies out there, so we appreciate your interest in joining our team.";
  const review = (role: string) =>
    `Our team is reviewing your application for the ${role} role. If your skills and experience are a good match, we’ll reach out to discuss next steps.`;
  const signature = "Best regards,\nThe Niural Recruiting Team";

  return {
    subject: `Thank you - we’ve received your application for ${jobTitle}`,
    text: [greeting, thanks, review(jobTitle), signature].join("\n\n"),
    inlinePngs,
    html: `<div style="width:100%;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">
      ${header}
      <p style="margin:24px 0 16px">${escapeText(greeting)}</p>
      <p style="margin:0 0 16px">${thanks}</p>
      <p style="margin:0 0 16px">${review(`<strong>${escapeText(jobTitle)}</strong>`)}</p>
      <p style="margin:0">${signature.replace("\n", "<br>")}</p>
    </div>`,
  };
}
