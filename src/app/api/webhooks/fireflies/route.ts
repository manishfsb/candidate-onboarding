import { after } from "next/server";
import { z } from "zod";
import { advance } from "@/features/interview/flow";
import { receiveNotes } from "@/features/interview/notes";
import { getDb } from "@/lib/db";
import { handleOnce, verifyFireflies } from "@/lib/webhooks";

export const maxDuration = 300;

const Event = z.object({ event: z.string().max(100), meeting_id: z.string().min(1).max(200), reprocessed_at: z.number().nullish() });

/** Fireflies says that a transcript or summary is ready. It wants an answer within 30 seconds, so Claude runs afterwards. */
export async function POST(request: Request) {
  const body = await request.text();
  if (!verifyFireflies(body, request.headers.get("x-hub-signature"))) return Response.json({ error: "Not allowed" }, { status: 401 });
  let json: unknown;
  try { json = JSON.parse(body); } catch { json = null; }
  const parsed = Event.safeParse(json);
  if (!parsed.success) return Response.json({ error: "Unknown event" }, { status: 400 });
  const { event, meeting_id, reprocessed_at } = parsed.data;
  if (!["meeting.transcribed", "meeting.summarized"].includes(event)) return Response.json({ result: "ignored" });

  const db = await getDb();
  let interviewId: string | null = null;
  try {
    const result = await handleOnce(db, { provider: "fireflies", id: `${event}:${meeting_id}:${reprocessed_at ?? ""}`, payload: parsed.data }, async () => {
      interviewId = await receiveNotes(db, meeting_id);
      if (!interviewId) console.info(`Fireflies meeting ${meeting_id} does not belong to an interview`);
    });
    if (interviewId) after(() => advance(interviewId!));
    return Response.json({ result });
  } catch (error) {
    console.error("Fireflies webhook failed:", error instanceof Error ? error.message : error);
    // Fireflies tries again after a server error.
    return Response.json({ error: "Could not fetch the transcript yet" }, { status: 503 });
  }
}
