import type { Db } from "./db";
import { hmacSha256, safeEqual } from "./crypto";

/**
 * Runs `handle` once per event, however many times the service delivers it. If it fails, the
 * next delivery tries again. Check the signature before calling this.
 */
export async function handleOnce(
  db: Db,
  event: { provider: string; id: string; payload: unknown },
  handle: () => Promise<void>,
): Promise<"processed" | "duplicate"> {
  const [claimed] = await db.query(
    `insert into webhook_events (provider, event_id, payload) values ($1, $2, $3)
     on conflict (provider, event_id) do update set attempted_at = now(), error = null
       where webhook_events.processed_at is null
         and (webhook_events.error is not null
              or webhook_events.attempted_at < now() - interval '10 minutes')
     returning event_id`,
    [event.provider, event.id, JSON.stringify(event.payload)],
  );
  if (!claimed) return "duplicate";
  const key = [event.provider, event.id];
  try {
    await handle();
  } catch (error) {
    await db.query("update webhook_events set error = $3 where provider = $1 and event_id = $2", [
      ...key,
      error instanceof Error ? error.message : String(error),
    ]);
    throw error;
  }
  await db.query("update webhook_events set processed_at = now() where provider = $1 and event_id = $2", key);
  return "processed";
}

export function verifyFireflies(rawBody: string, signature: string | null) {
  const secret = process.env.FIREFLIES_WEBHOOK_SECRET;
  return Boolean(secret && signature && safeEqual(signature, `sha256=${hmacSha256(secret, rawBody)}`));
}

export function verifySlack(rawBody: string, timestamp: string | null, signature: string | null) {
  const secret = process.env.SLACK_SIGNING_SECRET;
  if (!secret || !timestamp || !signature) return false;
  // Refuse anything older than five minutes, so a captured request cannot be replayed.
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) < 300)) return false;
  return safeEqual(signature, `v0=${hmacSha256(secret, `v0:${timestamp}:${rawBody}`)}`);
}
