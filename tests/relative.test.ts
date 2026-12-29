import { describe, expect, it } from "vitest";
import { callLink } from "@/features/dashboard/phone";
import { agoText, leftText, untilText } from "@/features/dashboard/relative";

const now = new Date("2026-12-28T15:00:00Z");
const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

describe("times in words", () => {
  it.each([[0, "just now"], [5, "just now"], [-1, "1 minute ago"], [-59, "59 minutes ago"], [-60, "1 hour ago"], [-23 * 60 - 59, "23 hours ago"], [-24 * 60, "1 day ago"], [-80 * 60, "3 days ago"]])(
    "%i minutes: %s", (minutes, text) => expect(agoText(at(minutes), now)).toBe(text));

  it.each([[-5, "now"], [0, "now"], [1, "in 1 minute"], [60, "in 1 hour"], [190, "in 3 hours, 10 minutes"], [24 * 60, "in 1 day"], [24 * 60 + 30, "in 1 day"], [52 * 60, "in 2 days, 4 hours"]])(
    "%i minutes ahead: %s", (minutes, text) => expect(untilText(at(minutes), now)).toBe(text));

  it.each([[-1, "expired"], [0, "expired"], [20, "20m"], [60, "1h"], [310, "5h 10m"], [1440, "1d"], [13 * 1440 + 23 * 60 + 5, "13d 23h"]])(
    "%i minutes left: %s", (minutes, text) => expect(leftText(at(minutes), now)).toBe(text));

  it("says when an interview is over", () => {
    expect(untilText(at(-10), now, at(35))).toBe("now");
    expect(untilText(at(-45), now, at(0))).toBe("ended");
  });
});

it.each([["+1 (555) 010-0199 x12", "tel:+15550100199"], ["555.010.0199 ext. 4", "tel:5550100199"], ["+977 980-555-0142", "tel:+9779805550142"]])(
  "dials %s without the extension", (phone, link) => expect(callLink(phone)).toBe(link));
