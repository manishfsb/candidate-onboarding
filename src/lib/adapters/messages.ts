import { isLive } from "../config";
import { getDb } from "../db";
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

/** Plain-text email in the format Gmail expects. Exported for tests. */
export function buildEmail(to: string, subject: string, text: string): string {
  // A line break in an address could add hidden recipients.
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(to)) throw new Error("Invalid email address");
  const body = Buffer.from(text, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  const encodedSubject = Buffer.from(subject.replace(/[\r\n]+/g, " "), "utf8").toString("base64");
  return [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${encodedSubject}?=`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
}

export async function sendEmail(message: Message & { subject: string }): Promise<SendResult> {
  const raw = Buffer.from(buildEmail(message.to, message.subject, message.text)).toString("base64url");
  return sendOnce("email", message, isLive.google(), async () =>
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
