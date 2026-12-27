import { after } from "next/server";
import { z } from "zod";
import { advance, handleJoin, slackPerson } from "@/features/onboarding/flow";
import { getDb } from "@/lib/db";
import { handleOnce, verifySlack } from "@/lib/webhooks";

export const maxDuration = 300;

const profile = z.object({ email: z.string().max(320).optional(), real_name: z.string().max(200).optional() });
const Body = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url_verification"), challenge: z.string().max(500) }),
  z.object({
    type: z.literal("event_callback"), event_id: z.string().min(1).max(200),
    event: z.object({
      type: z.string().max(100),
      user: z.object({ id: z.string().min(1).max(50), is_bot: z.boolean().optional(), real_name: z.string().max(200).optional(), profile: profile.optional() }).optional().catch(undefined),
    }),
  }),
]);

/** Slack says that someone joined the workspace. It wants an answer within 3 seconds, so Claude runs afterwards. */
export async function POST(request: Request) {
  const body = await request.text();
  if (!verifySlack(body, request.headers.get("x-slack-request-timestamp"), request.headers.get("x-slack-signature")))
    return Response.json({ error: "Not allowed" }, { status: 401 });
  let json: unknown;
  try { json = JSON.parse(body); } catch { json = null; }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return Response.json({ error: "Unknown event" }, { status: 400 });
  // Slack asks this once, when the address is added in the app's settings.
  if (parsed.data.type === "url_verification") return Response.json({ challenge: parsed.data.challenge });

  const { event, event_id } = parsed.data;
  if (event.type !== "team_join" || !event.user || event.user.is_bot) return Response.json({ result: "ignored" });
  const db = await getDb();
  let application: string | null = null;
  try {
    const person = await slackPerson(event.user);
    const result = await handleOnce(db, { provider: "slack", id: event_id, payload: { type: event.type, ...person } }, async () => {
      application = await handleJoin(db, person);
    });
    if (application) after(() => advance(application!));
    return Response.json({ result });
  } catch (error) {
    console.error("Slack webhook failed:", error instanceof Error ? error.message : error);
    // Slack tries again after an error. The timed job finds the person as well.
    return Response.json({ error: "Could not handle the event yet" }, { status: 503 });
  }
}
