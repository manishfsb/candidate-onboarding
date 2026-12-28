import { isLive } from "../config";
import { sha256 } from "../crypto";
import { deliverTo, withoutTag } from "../demo-inbox";
import { googleHeaders } from "./google-auth";
import { HttpError, requestJson } from "./http";

export interface TimeRange {
  start: Date;
  end: Date;
}
export type Rsvp = "needs_action" | "accepted" | "declined" | "tentative";

export interface Guest {
  email: string;
  /** Adds them with a Yes. Google may still ask them, depending on their own settings. */
  accepted?: boolean;
}

export interface Calendar {
  busy(calendarId: string | null, range: TimeRange): Promise<TimeRange[]>;
  /** True when anything other than the events in `ignore` takes this time, such as a meeting on top of our own hold. */
  clashes(calendarId: string | null, range: TimeRange, ignore: string[]): Promise<boolean>;
  /** Blocks a time. The same `key` always gives the same event, so retries are safe. */
  createHold(calendarId: string | null, input: TimeRange & { key: string; title: string }): Promise<string>;
  /** Creates the interview with a Meet link and emails the invite to the attendees. */
  createInterview(
    calendarId: string | null,
    input: TimeRange & { key: string; title: string; description: string; attendees: Guest[] },
  ): Promise<{ eventId: string; meetLink: string | null }>;
  /** Invites one more person and updates the text. The other guests keep their answers. Safe to repeat. */
  addGuest(
    calendarId: string | null,
    eventId: string,
    input: { email: string; title: string; description: string },
  ): Promise<{ meetLink: string | null }>;
  /** `notify` emails attendees that the event was cancelled. */
  deleteEvent(calendarId: string | null, eventId: string, notify?: boolean): Promise<void>;
  /** The guest's answer. "cancelled" means someone deleted the event in Google Calendar. */
  rsvp(calendarId: string | null, eventId: string, email: string): Promise<Rsvp | "cancelled">;
}

interface GoogleEvent {
  id: string;
  status: string;
  hangoutLink?: string;
  attendees?: { email: string; responseStatus: string; self?: boolean }[];
  /** "transparent" = shown as free. */
  transparency?: string;
}

const API = "https://www.googleapis.com/calendar/v3";
const eventsUrl = (id: string | null) =>
  `${API}/calendars/${encodeURIComponent(id || process.env.GOOGLE_CALENDAR_ID || "primary")}/events`;
// Google accepts our own event ids made of 0-9 and a-v.
const eventId = (key: string) => sha256(key).slice(0, 40);

/** Creates the event. If an earlier try already did, returns that one. */
async function insert(calendarId: string | null, key: string, query: string, body: object) {
  const id = eventId(key);
  const headers = await googleHeaders();
  try {
    return await requestJson<GoogleEvent>("Google Calendar", `${eventsUrl(calendarId)}?${query}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id, ...body }),
    });
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 409)) throw error;
    const existing = await requestJson<GoogleEvent>("Google Calendar", `${eventsUrl(calendarId)}/${id}`, { headers });
    if (existing.status === "cancelled")
      throw new Error("This calendar event was cancelled earlier. Use a new key to create another");
    return existing;
  }
}

const google: Calendar = {
  async busy(calendarId, range) {
    const id = calendarId || process.env.GOOGLE_CALENDAR_ID || "primary";
    const reply = await requestJson<{
      calendars: Record<string, { busy?: { start: string; end: string }[]; errors?: { reason: string }[] }>;
    }>("Google Calendar", `${API}/freeBusy`, {
      method: "POST",
      headers: await googleHeaders(),
      body: JSON.stringify({
        timeMin: range.start.toISOString(),
        timeMax: range.end.toISOString(),
        items: [{ id }],
      }),
    });
    const calendar = Object.values(reply.calendars)[0];
    // Google reports an unreadable calendar inside a successful reply. Never treat it as free.
    if (!calendar || calendar.errors?.length)
      throw new Error(`Could not read the calendar: ${calendar?.errors?.[0]?.reason ?? "no data"}`);
    return (calendar.busy ?? []).map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
  },

  async clashes(calendarId, range, ignore) {
    const query = new URLSearchParams({
      timeMin: range.start.toISOString(), timeMax: range.end.toISOString(), singleEvents: "true", maxResults: "250",
    });
    const { items = [] } = await requestJson<{ items?: GoogleEvent[] }>(
      "Google Calendar", `${eventsUrl(calendarId)}?${query}`, { headers: await googleHeaders() });
    return items.some((event) =>
      !ignore.includes(event.id) && event.status !== "cancelled" && event.transparency !== "transparent" &&
      !event.attendees?.some((guest) => guest.self && guest.responseStatus === "declined"));
  },

  async createHold(calendarId, { key, title, start, end }) {
    const event = await insert(calendarId, key, "sendUpdates=none", {
      summary: title,
      status: "tentative",
      transparency: "opaque",
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
    });
    return event.id;
  },

  async createInterview(calendarId, { key, title, description, attendees, start, end }) {
    let event = await insert(calendarId, key, "sendUpdates=all&conferenceDataVersion=1", {
      summary: title,
      description,
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
      attendees: attendees.map(({ email, accepted }) => ({ email: deliverTo(email), ...(accepted && { responseStatus: "accepted" }) })),
      conferenceData: {
        createRequest: { requestId: eventId(key), conferenceSolutionKey: { type: "hangoutsMeet" } },
      },
    });
    // Google sometimes creates the Meet link a moment after the event.
    for (let i = 0; i < 3 && !event.hangoutLink; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      event = await requestJson("Google Calendar", `${eventsUrl(calendarId)}/${event.id}`, {
        headers: await googleHeaders(),
      });
    }
    return { eventId: event.id, meetLink: event.hangoutLink ?? null };
  },

  async addGuest(calendarId, id, { email, title, description }) {
    const url = `${eventsUrl(calendarId)}/${encodeURIComponent(id)}`;
    const headers = await googleHeaders();
    const event = await requestJson<GoogleEvent>("Google Calendar", url, { headers });
    if (event.status === "cancelled") throw new Error("This calendar event was deleted in Google Calendar");
    const guests = event.attendees ?? [];
    const address = deliverTo(email);
    if (!guests.some((guest) => guest.email.toLowerCase() === address.toLowerCase()))
      await requestJson("Google Calendar", `${url}?sendUpdates=all`, {
        method: "PATCH",
        headers,
        // Google replaces the whole list, so the others are sent back as they were.
        body: JSON.stringify({ summary: title, description, attendees: [...guests, { email: address }] }),
      });
    return { meetLink: event.hangoutLink ?? null };
  },

  async deleteEvent(calendarId, id, notify = false) {
    try {
      await requestJson(
        "Google Calendar",
        `${eventsUrl(calendarId)}/${encodeURIComponent(id)}?sendUpdates=${notify ? "all" : "none"}`,
        { method: "DELETE", headers: await googleHeaders() },
      );
    } catch (error) {
      // Already gone is fine.
      if (!(error instanceof HttpError && [404, 410].includes(error.status))) throw error;
    }
  },

  async rsvp(calendarId, id, email) {
    const event = await requestJson<GoogleEvent>(
      "Google Calendar",
      `${eventsUrl(calendarId)}/${encodeURIComponent(id)}`,
      { headers: await googleHeaders() },
    );
    if (event.status === "cancelled") return "cancelled";
    const address = deliverTo(email).toLowerCase();
    const guests = event.attendees ?? [];
    // The plain address counts too, but never another guest's tagged one.
    const status = [address, withoutTag(address)]
      .map((from) => guests.find((a) => a.email.toLowerCase() === from)?.responseStatus)
      .find((answer) => answer && answer !== "needsAction");
    return status === "accepted" || status === "declined" || status === "tentative" ? status : "needs_action";
  },
};

/** Every weekday 12:00-13:00 and 15:00-16:00 New York time (EST) is busy. */
const mock: Calendar = {
  async busy(_calendarId, range) {
    const result: TimeRange[] = [];
    const day = new Date(range.start);
    day.setUTCHours(0, 0, 0, 0);
    for (; day < range.end; day.setUTCDate(day.getUTCDate() + 1)) {
      if ([0, 6].includes(day.getUTCDay())) continue;
      for (const hour of [17, 20]) {
        const start = new Date(day.getTime() + hour * 3_600_000);
        const end = new Date(start.getTime() + 3_600_000);
        if (end > range.start && start < range.end) result.push({ start, end });
      }
    }
    return result;
  },
  clashes: async () => false,
  createHold: async (_calendarId, { key }) => `mock_${eventId(key)}`,
  createInterview: async (_calendarId, { key }) => ({
    eventId: `mock_${eventId(key)}`,
    meetLink: `https://meet.example.com/${eventId(key).slice(0, 10)}`,
  }),
  addGuest: async (_calendarId, id) => ({ meetLink: `https://meet.example.com/${id.replace("mock_", "").slice(0, 10)}` }),
  deleteEvent: async () => {},
  rsvp: async () => "needs_action",
};

export const calendar = (): Calendar => (isLive.google() ? google : mock);
