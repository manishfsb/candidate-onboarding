import { isLive } from "../config";
import { getDb } from "../db";
import { deliverTo } from "../demo-inbox";
import { letterheadPngs, withLetterhead } from "../letterhead";
import { googleHeaders } from "./google-auth";
import { requestJson } from "./http";

interface Message {
  to: string;
  text: string;
  /** Names this exact message, e.g. `nudge:<interview id>`. It is sent once per key. */
  dedupeKey: string;
  applicationId?: string;
}

export type SendResult = "sent" | "duplicate";

/**
 * Saves the message, sends it, then records the outcome. A failed message can be retried with
 * the same key. Do not call this inside a database transaction: a rollback cannot unsend it.
 */
async function sendOnce(
  channel: "email" | "slack",
  message: Message & { subject?: string },
  live: boolean,
  deliver: () => Promise<unknown>,
): Promise<SendResult> {
  const db = await getDb();
  const [row] = await db.query<{ id: string }>(
    `insert into messages (dedupe_key, channel, recipient, subject, body, is_mock, application_id)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (dedupe_key) do update
       set status = 'sending', error = null, attempted_at = now(), is_mock = excluded.is_mock,
           recipient = excluded.recipient, subject = excluded.subject, body = excluded.body
       where messages.status = 'failed'
     returning id`,
    [message.dedupeKey, channel, message.to, message.subject ?? null, message.text, !live, message.applicationId ?? null],
  );
  if (!row) return "duplicate";
  try {
    if (live) await deliver();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await db.query("update messages set status = 'failed', error = $2 where id = $1", [row.id, reason]);
    throw error;
  }
  await db.query("update messages set status = 'sent', sent_at = now() where id = $1", [row.id]);
  return "sent";
}

function encodeBody(content: Buffer): string {
  return content.toString("base64").replace(/.{76}(?=.)/g, "$&\r\n");
}

function emailPart(type: "plain" | "html", content: string): string {
  return [
    `Content-Type: text/${type}; charset="UTF-8"`,
    "Content-Transfer-Encoding: base64",
    "",
    encodeBody(Buffer.from(content)),
  ].join("\r\n");
}

type InlinePngs = Record<string, Buffer>;

// Group the images with the HTML only, so the plain-text alternative stands alone.
function htmlPart(html: string, inlinePngs?: InlinePngs): string {
  const body = emailPart("html", html);
  const images = Object.entries(inlinePngs ?? {});
  if (!images.length) return body;

  const boundary = "niural-related";
  const parts = [
    `Content-Type: multipart/related; type="text/html"; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    body,
  ];
  for (const [id, png] of images) {
    if (!/^[a-z0-9-]+$/i.test(id)) throw new Error("Invalid inline image ID");
    parts.push(
      `--${boundary}`,
      "Content-Type: image/png",
      `Content-ID: <${id}@portal.local>`,
      "Content-Disposition: inline",
      "Content-Transfer-Encoding: base64",
      "",
      encodeBody(png),
    );
  }
  return [...parts, `--${boundary}--`, ""].join("\r\n");
}

/** A PDF the reader can save. */
export interface Attachment { filename: string; pdf: Buffer }

/** The name for `Content-Disposition`, with a plain version for old mail apps and browsers. */
export function namedFile(kind: "inline" | "attachment", filename: string): string {
  const plain = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const full = encodeURIComponent(filename).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16));
  return `${kind}; filename="${plain}"; filename*=UTF-8''${full}`;
}

/** Gmail uses the last supported alternative. Always include a plain-text version. */
export function buildEmail(to: string, subject: string, text: string, html?: string, inlinePngs?: InlinePngs, attachment?: Attachment): string {
  // A line break in an address could add hidden recipients.
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(to)) throw new Error("Invalid email address");
  const encodedSubject = Buffer.from(subject.replace(/[\r\n]+/g, " "), "utf8").toString("base64");
  const headers = [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${encodedSubject}?=`,
    // Mail apps such as Outlook show this mark. Gmail decides about importance and spam by itself.
    "Importance: high",
    "MIME-Version: 1.0",
  ];
  const message = messagePart(text, html, inlinePngs);
  if (!attachment) return [...headers, message].join("\r\n");

  const boundary = "niural-mixed";
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    message,
    `--${boundary}`,
    "Content-Type: application/pdf",
    `Content-Disposition: ${namedFile("attachment", attachment.filename)}`,
    "Content-Transfer-Encoding: base64",
    "",
    encodeBody(attachment.pdf),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

function messagePart(text: string, html?: string, inlinePngs?: InlinePngs): string {
  const plain = emailPart("plain", text);
  if (!html) return plain;

  // Base64 bodies cannot contain a delimiter beginning with two hyphens.
  const boundary = "niural-alternative";
  return [
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    plain,
    `--${boundary}`,
    htmlPart(html, inlinePngs),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** Every email gets the Niural header. `html` is the part below it. Without it, the text is used. */
export async function sendEmail(message: Message & { subject: string; html?: string; attachment?: Attachment }): Promise<SendResult> {
  const { subject, text, html, attachment } = message;
  const to = deliverTo(message.to);
  const raw = Buffer.from(buildEmail(to, subject, text, withLetterhead(text, html), letterheadPngs, attachment)).toString("base64url");
  return sendOnce("email", { ...message, to }, isLive.google(), async () =>
    requestJson("Gmail", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: await googleHeaders(),
      body: JSON.stringify({ raw }),
    }),
  );
}

/** `to` is a Slack channel or user id. */
export async function sendSlack(message: Message): Promise<SendResult> {
  return sendOnce("slack", message, isLive.slack(), async () => {
    // Slack reports most errors inside a successful reply.
    const reply = await requestJson<{ ok: boolean; error?: string }>(
      "Slack",
      "https://slack.com/api/chat.postMessage",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({ channel: message.to, text: message.text }),
      },
    );
    if (!reply.ok) throw new Error(`Slack refused the message: ${reply.error}`);
  });
}
