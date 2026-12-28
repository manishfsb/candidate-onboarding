import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/features/dashboard/activity";
import { eventCalendar, zoneNames } from "@/features/dashboard/events";

const NY = "America/New_York";
/** Tuesday, 10:00 AM in New York */
const now = new Date("2026-12-29T15:00:00Z");
const at = (start: string, minutes = 45, id = start, state: CalendarEvent["state"] = "booked") => ({
  id, state, interviewer: "Dana Ellis", interviewer_id: "dana", interviewer_no: 0, title: "Product Manager", full_name: "Grace Kim", round: 1,
  starts_at: new Date(start), ends_at: new Date(Date.parse(start) + minutes * 60_000),
});
type Calendar = ReturnType<typeof eventCalendar>;
const days = (calendar: Calendar) => calendar.days.map(({ day }) => day.slice(5));
const pieces = (calendar: Calendar) => calendar.days.flatMap((day) => day.pieces);
const ids = (calendar: Calendar) => pieces(calendar).map((piece) => piece.event.id);

describe("the events calendar", () => {
  it("shows this week from Monday, and the working day when nothing is booked", () => {
    const calendar = eventCalendar([], now, NY);
    expect(days(calendar)).toEqual(["12-28", "12-29", "12-30", "12-31", "01-01"]);
    expect(calendar.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(calendar).toMatchObject({ isCurrent: true, upcoming: 0 });
  });

  it("goes a week forward and back", () => {
    const events = [
      at("2026-12-22T15:00:00Z", 45, "last week"), at("2026-12-28T15:00:00Z", 45, "yesterday"),
      at("2026-12-30T15:00:00Z", 45, "tomorrow"), at("2027-01-05T15:00:00Z", 45, "next week"),
    ];
    const calendar = eventCalendar(events, now, NY);
    expect(ids(calendar)).toEqual(["yesterday", "tomorrow"]);
    expect(calendar.upcoming).toBe(2);
    const next = eventCalendar(events, now, NY, calendar.next);
    expect(days(next)).toEqual(["01-04", "01-05", "01-06", "01-07", "01-08"]);
    expect(ids(next)).toEqual(["next week"]);
    expect(next.isCurrent).toBe(false);
    expect(eventCalendar(events, now, NY, next.previous)).toMatchObject({ week: calendar.week, isCurrent: true });
    expect(ids(eventCalendar(events, now, NY, calendar.previous))).toEqual(["last week"]);
  });

  it("goes back one year, and no further", () => {
    const first = eventCalendar([], now, NY, "2020-01-01");
    expect(first).toMatchObject({ week: "2025-12-29", previous: null });
    expect(eventCalendar([], now, NY, "2026-01-05").previous).toBe("2025-12-29");
  });

  it("keeps an interview that is going on, and counts one that ended early as over", () => {
    const calendar = eventCalendar([at("2026-12-29T14:30:00Z", 45, "running"), at("2026-12-29T14:45:00Z", 45, "done early", "ended")], now, NY);
    expect(ids(calendar)).toEqual(["running", "done early"]);
    expect(calendar).toMatchObject({ upcoming: 1, blocked: 0 });
  });

  it("opens the week of any day in the address, and this week when it is not a day", () => {
    for (const day of ["2027-01-04", "2027-01-07", "2027-01-10"]) expect(eventCalendar([], now, NY, day).week).toBe("2027-01-04");
    for (const day of ["", "next", "2027-02-31", "2027-13-01", "9999-12-31"]) expect(eventCalendar([], now, NY, day).isCurrent).toBe(true);
  });

  it("counts held times apart from interviews, and drops them once they have passed", () => {
    const calendar = eventCalendar([
      at("2026-12-28T15:00:00Z", 45, "passed", "held"), at("2026-12-30T15:00:00Z", 45, "held", "held"),
      at("2026-12-30T17:00:00Z", 45, "asked", "asked"), at("2026-12-31T15:00:00Z", 45, "booked"),
    ], now, NY);
    expect(ids(calendar)).toEqual(["held", "asked", "booked"]);
    expect(calendar).toMatchObject({ upcoming: 1, blocked: 2 });
  });

  it("adds a weekend day and an early hour only for an interview on them", () => {
    const calendar = eventCalendar([at("2027-01-02T12:00:00Z")], now, NY);
    expect(days(calendar)).toEqual(["12-28", "12-29", "12-30", "12-31", "01-01", "01-02"]);
    expect(calendar.hours[0]).toBe(7);
  });

  it("starts with the next week on a weekend, unless an interview is still to come on it", () => {
    const saturday = new Date("2027-01-02T15:00:00Z");
    expect(eventCalendar([], saturday, NY).week).toBe("2027-01-04");
    expect(eventCalendar([at("2027-01-02T13:00:00Z")], saturday, NY).week).toBe("2027-01-04");
    expect(eventCalendar([at("2027-01-03T16:00:00Z")], saturday, NY).week).toBe("2026-12-28");
    const sunday = new Date("2027-01-03T15:00:00Z");
    expect(eventCalendar([at("2027-01-04T16:00:00Z")], sunday, NY).week).toBe("2027-01-04");
  });

  it("follows the viewer's own day", () => {
    // Sunday evening in New York is Monday morning in Kathmandu.
    const evening = new Date("2027-01-04T01:00:00Z");
    expect(eventCalendar([], evening, NY).today).toBe("2027-01-03");
    expect(eventCalendar([], evening, "Asia/Kathmandu").today).toBe("2027-01-04");
  });

  it("names the time zone of the days that are shown", () => {
    expect(zoneNames(["2026-12-28", "2027-01-01"], NY)).toEqual(["New York (EST, GMT-5)"]);
    expect(zoneNames(["2027-07-05", "2027-07-09"], NY)).toEqual(["New York (EDT, GMT-4)"]);
    // The clocks change on Sunday, March 14 in New York and on Sunday, April 4 in Sydney.
    expect(zoneNames(["2027-03-13", "2027-03-14"], NY)).toHaveLength(2);
    expect(zoneNames(["2027-03-29", "2027-04-03"], "Australia/Sydney")).toHaveLength(1);
    expect(zoneNames(["2027-04-03", "2027-04-04"], "Australia/Sydney")).toHaveLength(2);
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) expect(zoneNames(["2027-01-04"], zone)).toHaveLength(1);
  });

  it("draws the working day after a clock change", () => {
    // New York moves its clocks on March 14, 2027. The working day goes from 14:00-22:00 to 13:00-21:00 in UTC.
    expect(eventCalendar([], now, "UTC", "2027-03-08").hours).toEqual([13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(eventCalendar([], now, "UTC", "2027-03-15").hours).toEqual([13, 14, 15, 16, 17, 18, 19, 20]);
    expect(eventCalendar([], now, NY, "2027-03-08").hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
  });

  it("puts interviews at the same time next to each other", () => {
    const calendar = eventCalendar([
      at("2026-12-30T15:00:00Z", 45, "a"), at("2026-12-30T15:30:00Z", 45, "b"),
      at("2026-12-30T15:45:00Z", 45, "c"), at("2026-12-30T18:00:00Z", 45, "alone"),
    ], now, NY);
    expect(pieces(calendar).map(({ event, lane, lanes }) => [event.id, lane, lanes])).toEqual([["a", 0, 2], ["b", 1, 2], ["c", 0, 2], ["alone", 0, 1]]);
  });

  it("lists each interviewer of the shown week once, in a fixed order", () => {
    const rachel = { interviewer: "Rachel Stone", interviewer_id: "rachel", interviewer_no: 1 };
    const events = [
      { ...at("2026-12-30T15:00:00Z", 45, "a"), ...rachel }, at("2026-12-30T15:00:00Z", 45, "b"),
      at("2026-12-31T15:00:00Z", 45, "c"), { ...at("2027-01-05T15:00:00Z", 45, "d"), ...rachel },
    ];
    // Whatever the order in the database, Dana is on the left and Rachel on the right.
    expect(pieces(eventCalendar(events, now, NY)).map(({ event, lane }) => [event.id, lane])).toEqual([["b", 0], ["a", 1], ["c", 0]]);
    const names = (week?: string) => eventCalendar(events, now, NY, week).people.map(({ name, no }) => [name, no]);
    expect(names()).toEqual([["Dana Ellis", 0], ["Rachel Stone", 1]]);
    expect(names("2027-01-04")).toEqual([["Rachel Stone", 1]]);
    expect(names("2027-01-11")).toEqual([]);
  });

  it("draws an interview that passes midnight on both days and announces it once", () => {
    // 1:00 PM in New York is 11:45 PM in Kathmandu.
    const calendar = eventCalendar([at("2026-12-30T18:00:00Z")], now, "Asia/Kathmandu");
    expect(pieces(calendar).map(({ day, from, to, first }) => [day, from, to, first])).toEqual([
      ["2026-12-30", 1425, 1440, true], ["2026-12-31", 0, 30, false],
    ]);
    expect(calendar.upcoming).toBe(1);
    expect(calendar.hours).not.toContain(12);
  });
});
