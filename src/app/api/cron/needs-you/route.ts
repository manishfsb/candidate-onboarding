import { sendDigest } from "@/features/needs-you/digest";
import { isCronRequest } from "@/lib/auth";

export const maxDuration = 60;

/** The daily "Needs you" message. No timer calls it yet. Every hour is enough, because it sends once a day. */
export async function POST(request: Request) {
  if (!isCronRequest(request)) return Response.json({ error: "Not allowed" }, { status: 401 });
  try {
    return Response.json(await sendDigest());
  } catch (error) {
    console.error("Needs you: the daily message failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "The daily message was not sent" }, { status: 500 });
  }
}
