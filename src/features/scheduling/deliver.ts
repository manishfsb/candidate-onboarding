import { sendEmail } from "@/lib/adapters/messages";
import type { Db } from "@/lib/db";

const STUCK_AFTER = "10 minutes";

export const unsure = (name: string) =>
  `An email to ${name} may not have arrived, because the app stopped while sending it. Suggested: check the outbox and contact them, or send new times.`;

/** When this email really went out. Null when it has not. */
export async function sentAt(db: Db, dedupeKey: string): Promise<Date | null> {
  const [row] = await db.query<{ sent_at: Date | null }>("select sent_at from messages where dedupe_key = $1 and status = 'sent'", [dedupeKey]);
  return row?.sent_at ?? null;
}

/**
 * Sends an email once and says whether it really went out. `sendEmail` answers "duplicate" both
 * for a finished email and for one that another process is still sending, so this looks it up.
 * "stuck" means the app stopped while sending: it may or may not have arrived, so a person decides.
 */
export async function deliver(db: Db, email: Parameters<typeof sendEmail>[0]): Promise<"sent" | "sending" | "stuck"> {
  if ((await sendEmail(email)) === "sent") return "sent";
  const [row] = await db.query<{ status: string; stuck: boolean }>(
    `select status, attempted_at < now() - interval '${STUCK_AFTER}' as stuck from messages where dedupe_key = $1`,
    [email.dedupeKey],
  );
  if (row?.status === "sent") return "sent";
  return row?.stuck ? "stuck" : "sending";
}
