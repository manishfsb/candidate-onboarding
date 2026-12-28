import { describe, expect, it } from "vitest";
import { eventCalendar } from "@/features/dashboard/events";

const NY = "America/New_York";
/** Monday, 10:00 AM in New York */
const now = new Date("2026-12-28T15:00:00Z");
const at = (start: string, minutes = 45, id = start) => ({
  id, title: "Product Manager", full_name: "Grace Kim", round: 1,
  starts_at: new Date(start), ends_at: new Date(Date.parse(start) + minutes * 60_000),
});
const days = (calendar: ReturnType<typeof eventCalendar>) => calendar.weeks.map((week) => week.map(({ day }) => day.slice(5)));
const pieces = (calendar: ReturnType<typeof eventCalendar>) => calendar.weeks.flat().flatMap((day) => day.pieces);

describe("the two-week calendar", () => {
  it("shows ten working days from today, and the working day when nothing is booked", () => {
    const calendar = eventCalendar([], now, NY);
    expect(days(calendar)).toEqual([["12-28", "12-29", "12-30", "12-31", "01-01"], ["01-04", "01-05", "01-06", "01-07", "01-08"]]);
    expect(calendar.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(calendar.count).toBe(0);
  });

  it("adds a weekend day and an early hour only for an interview on them", () => {
    const calendar = eventCalendar([at("2027-01-02T12:00:00Z")], now, NY);
    expect(days(calendar)[0]).toEqual(["12-28", "12-29", "12-30", "12-31", "01-01", "01-02"]);
    expect(calendar.hours[0]).toBe(7);
  });

  it("draws the whole working day on both sides of a clock change", () => {
    // New York moves its clocks on March 14, 2027. The working day goes from 14:00-22:00 to 13:00-21:00 in UTC.
    const before = new Date("2027-03-12T15:00:00Z");
    expect(eventCalendar([], before, "UTC").hours).toEqual([13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(eventCalendar([], before, NY).hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
  });

  it("starts on the viewer's own day, also when that is a weekend", () => {
    expect(eventCalendar([], new Date("2026-12-29T03:00:00Z"), NY).today).toBe("2026-12-28");
    expect(eventCalendar([], new Date("2026-12-29T03:00:00Z"), "Asia/Kathmandu").today).toBe("2026-12-29");
    expect(days(eventCalendar([], new Date("2027-01-02T15:00:00Z"), NY))[0]).toEqual(["01-04", "01-05", "01-06", "01-07", "01-08"]);
  });

  it("lists interviews after the two weeks separately and drops the ones that are over", () => {
    const calendar = eventCalendar([
      at("2026-12-28T14:00:00Z", 60, "over"), at("2026-12-28T14:30:00Z", 45, "running"),
      at("2027-01-08T20:00:00Z", 45, "last day"), at("2027-01-11T15:00:00Z", 45, "after"),
    ], now, NY);
    expect(pieces(calendar).map((piece) => piece.event.id)).toEqual(["running", "last day"]);
    expect(calendar.later.map((event) => event.id)).toEqual(["after"]);
    expect(calendar.count).toBe(2);
  });

  it("puts interviews at the same time next to each other", () => {
    const calendar = eventCalendar([
      at("2026-12-29T15:00:00Z", 45, "a"), at("2026-12-29T15:30:00Z", 45, "b"),
      at("2026-12-29T15:45:00Z", 45, "c"), at("2026-12-29T18:00:00Z", 45, "alone"),
    ], now, NY);
    expect(pieces(calendar).map(({ event, lane, lanes }) => [event.id, lane, lanes])).toEqual([["a", 0, 2], ["b", 1, 2], ["c", 0, 2], ["alone", 0, 1]]);
  });

  it("draws an interview that passes midnight on both days and counts it once", () => {
    // 1:00 PM in New York is 11:45 PM in Kathmandu.
    const calendar = eventCalendar([at("2026-12-29T18:00:00Z")], now, "Asia/Kathmandu");
    expect(pieces(calendar).map(({ day, from, to, first }) => [day, from, to, first])).toEqual([
      ["2026-12-29", 1425, 1440, true], ["2026-12-30", 0, 30, false],
    ]);
    expect(calendar.count).toBe(1);
    expect(calendar.hours).not.toContain(12);
  });
});
