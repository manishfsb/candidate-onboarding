import { isLive } from "../config";
import { requestJson } from "./http";

export interface MeetingNotes {
  externalId: string;
  meetingLink: string | null;
  content: string;
  summary: string;
  isMock: boolean;
}

async function fireflies<T>(query: string, variables: object): Promise<T> {
  const reply = await requestJson<{ data?: T; errors?: { message: string }[] }>(
    "Fireflies",
    "https://api.fireflies.ai/graphql",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.FIREFLIES_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    },
  );
  if (reply.errors?.length || !reply.data) throw new Error(`Fireflies: ${reply.errors?.[0]?.message ?? "empty reply"}`);
  return reply.data;
}

/** Sends the recording bot to a meeting that is in progress. Limit: 3 calls per 20 minutes. */
export async function joinMeeting(meetLink: string, title: string): Promise<{ isMock: boolean }> {
  if (!isLive.notetaker()) return { isMock: true };
  const reply = await fireflies<{ addToLiveMeeting: { success: boolean } }>(
    `mutation Join($link: String!, $title: String) {
       addToLiveMeeting(meeting_link: $link, title: $title) { success }
     }`,
    { link: meetLink, title },
  );
  if (!reply.addToLiveMeeting.success) throw new Error("Fireflies could not join the meeting");
  return { isMock: false };
}

/** Looks for a finished meeting by its link, in case the webhook never arrived. */
export async function findMeeting(meetLink: string, from: Date): Promise<string | null> {
  if (!isLive.notetaker()) return null;
  const { transcripts } = await fireflies<{ transcripts: { id: string; meeting_link: string | null }[] | null }>(
    `query Recent($from: DateTime) { transcripts(fromDate: $from, limit: 50) { id meeting_link } }`,
    { from: from.toISOString() },
  );
  return transcripts?.find((t) => sameMeeting(t.meeting_link, meetLink))?.id ?? null;
}

/** Compares the address only. Services add their own parameters to a link. */
export function sameMeeting(a: string | null, b: string | null): boolean {
  const plain = (link: string | null) => link?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[?#].*$/, "").replace(/\/$/, "");
  return Boolean(plain(a)) && plain(a) === plain(b);
}

/** Fetches a finished meeting. The id arrives in the webhook as `meeting_id`. */
export async function fetchNotes(meetingId: string): Promise<MeetingNotes> {
  if (!isLive.notetaker()) return mockNotes(meetingId);
  const { transcript } = await fireflies<{
    transcript: {
      id: string;
      meeting_link: string | null;
      sentences: { speaker_name: string | null; text: string }[] | null;
      summary: { short_summary: string | null; overview: string | null } | null;
    } | null;
  }>(
    `query Notes($id: String!) {
       transcript(id: $id) { id meeting_link sentences { speaker_name text } summary { short_summary overview } }
     }`,
    { id: meetingId },
  );
  if (!transcript?.sentences?.length) throw new Error("The transcript is not ready yet");
  return {
    externalId: transcript.id,
    meetingLink: transcript.meeting_link,
    content: transcript.sentences.map((s) => `${s.speaker_name ?? "Unknown"}: ${s.text}`).join("\n"),
    // Fireflies rewrites its overview after the call, sometimes down to one line. The short summary is a full paragraph.
    summary: transcript.summary?.short_summary || transcript.summary?.overview || "",
    isMock: false,
  };
}

export function mockNotes(externalId: string): MeetingNotes {
  return {
    externalId,
    meetingLink: null,
    isMock: true,
    summary:
      "The candidate described leading a payroll integration used by 40 customers, explained how they handled a failed release, and asked about team structure. SQL depth was not covered.",
    content: [
      "Interviewer: Thanks for joining. Tell me about a project you are proud of.",
      "Candidate: I led our payroll integration. It went from idea to 40 customers in five months.",
      "Interviewer: What went wrong along the way?",
      "Candidate: Our first release sent duplicate webhooks. I paused the rollout, added an idempotency key, and wrote the customer notice myself.",
      "Interviewer: How do you decide what to automate with AI?",
      "Candidate: I start with the step people repeat most, then keep a person on any decision that affects someone's job or pay.",
      "Interviewer: Do you have questions for me?",
      "Candidate: How is the team structured, and what would success look like after 90 days?",
    ].join("\n"),
  };
}
