import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const requireAdmin = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), requireAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { canInviteAll, foldRows, pathOf, type Need, type Waiting } from "@/features/needs-you";
import { loadInvites } from "@/features/needs-you/actions";
import { WaitingLists } from "@/features/needs-you/waiting-lists";

const now = new Date("2026-12-28T15:00:00Z");
let n = 0;
function person(name: string, kind: Need["kind"], stage: string, more: Partial<Need> = {}): Waiting {
  const need: Need = { kind, group: "you", urgent: false, since: new Date(now.getTime() - 30 * 3_600_000), text: `${name} waits.`, suggestion: "Do it.", ...more };
  return { id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, name, phone: null, job: "Manual QA", stage, stageSince: now, needs: [need] };
}
const many = (count: number, kind: Need["kind"], stage: string) => Array.from({ length: count }, (_, i) => person(`${stage} ${i}`, kind, stage));
const show = (list: Waiting[]) => renderToStaticMarkup(createElement(WaitingLists, { rows: foldRows(list), now }));

describe("the lists on the homepage", () => {
  it("puts each person below whoever has to move first, and links to the right part of the profile", () => {
    const [ours, theirs] = [person("Ethan Parker", "decide", "Offer", { urgent: true, section: "offer" }), person("Casey Demo", "choose_time", "Shortlisted", { group: "others", section: "scheduling" })];
    const [us, others] = show([ours, theirs]).split("Waiting for someone else");
    expect(us).toContain("Ethan Parker");
    expect(us).toContain(`/admin/candidates/${ours.id}#offer`);
    expect(us).toContain("Urgent");
    expect(us).not.toContain("Casey Demo");
    expect(others).toContain(`/admin/candidates/${theirs.id}#scheduling`);
    expect(others).not.toContain("Urgent");
  });

  it("says when the reminder email went out, and offers a call when there is a number", () => {
    const casey = person("Casey Demo", "choose_time", "Shortlisted", { group: "others", call: true, reminded: new Date(now.getTime() - 5 * 3_600_000) });
    expect(show([casey])).toMatch(/A reminder email was sent <time[^>]*>5 hours ago<\/time>\./);
    expect(show([casey])).toContain("There is no phone number for them.");
    expect(show([casey])).not.toContain("tel:");
    const html = show([{ ...casey, phone: "+1 (555) 010-0142 x12" }]);
    expect(html).toContain('href="tel:+15550100142"');
    expect(html).not.toContain("(555) 010-0142");
    expect(html).not.toContain("There is no phone number");
    // A link inside a link would break both.
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>).)*<a /);
  });

  it("offers one button only for shortlisted people without an interview", () => {
    expect(show(many(5, "not_invited", "Shortlisted"))).toContain("Invite all");
    expect(show(many(3, "not_invited", "Shortlisted"))).not.toContain("Invite all");
    expect(show(many(5, "below_threshold", "Screened"))).not.toContain("Invite all");
    // The bulk step only invites shortlisted people, so another stage must not get the button.
    const mixed = foldRows([...many(4, "not_invited", "Shortlisted"), ...many(4, "not_invited", "Second Interview")]);
    expect(mixed.map((row) => [row.people.length, canInviteAll(row), pathOf(row)])).toEqual([
      [4, true, "/admin"], [4, false, "/admin/candidates?stage=second"]]);
  });

  it("shows the first five rows, keeps the rest one click away, and counts people", () => {
    const html = show([...Array.from({ length: 6 }, (_, i) => person(`Person ${i}`, "decide", "Offer")), ...many(7, "below_threshold", "Screened")]);
    const [shown, hidden] = html.split("<summary");
    expect(shown).toContain("Person 4");
    expect(shown).not.toContain("Person 5");
    expect(hidden).toContain("Show 2 more");
    expect(hidden).toContain("7 people");
    expect(html).toMatch(/Waiting for us <span>13<\/span>/);
  });

  it("shows the same notice once, however many people it is about", () => {
    const busy = (name: string, text: string) => person(name, "notice", "Shortlisted", { text, suggestion: "Open the profile." });
    const rows = foldRows([busy("A", "Marcus is busy."), busy("B", "Rachel is busy."), busy("C", "Marcus is busy.")]);
    expect(rows.map((row) => [row.people.map((p) => p.name).join(), row.detail])).toEqual([["A,C", "Marcus is busy."], ["B", undefined]]);
    expect(rows[0].suggestion).toBe("Open each profile.");
  });

  it("says so when nobody is waiting, and shows names as plain text", () => {
    expect(show([])).toContain("Nothing is waiting for us.");
    expect(show([])).toContain("Nobody is keeping us waiting.");
    expect(show([person("<img src=x>", "notice", "Shortlisted")])).not.toContain("<img src=x>");
  });

  it("does not load the invite preview for strangers", async () => {
    requireAdmin.mockRejectedValueOnce(new Error("Not allowed"));
    await expect(loadInvites()).rejects.toThrow("Not allowed");
  });
});
