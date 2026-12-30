import { afterEach, expect, test, vi } from "vitest";
import { choosePlace, chooseResume, markApplied, newResume, resumeSession } from "@/features/portal/resume-session";

const first = new File(["one"], "first.pdf");
const second = new File(["two"], "second.pdf");
afterEach(() => {
  vi.unstubAllGlobals();
  newResume();
});

for (const purpose of ["matches", "details"] as const) {
  test(`a document refused by ${purpose} cannot follow the applicant`, async () => {
    vi.stubGlobal("fetch", async () => Response.json({ errors: { resume: "Not a resume" } }, { status: 422 }));
    await chooseResume(first, purpose, 1024);
    expect(resumeSession().error).toBe("Not a resume");
    expect(resumeSession().file).toBeUndefined();
    expect(resumeSession().reading).toBeUndefined();
  });
}

test("a pending read and its result stay available across page visits", async () => {
  const data = { contact: { fullName: "Maya Chen" }, matches: [], compared: 1, open: 1, isMock: true };
  vi.stubGlobal("fetch", async () => Response.json(data));
  const pending = chooseResume(first, "matches", 1024);
  expect(resumeSession().file).toBe(first);
  expect(resumeSession().reading).toBe("matches");
  await pending;
  expect(resumeSession().contact).toEqual(data.contact);
  expect(resumeSession().result).toEqual(data);
  expect(resumeSession().reading).toBeUndefined();
});

test("a late refusal never clears the replacement, even when the network ignores cancellation", async () => {
  let finish!: (value: Response) => void;
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { finish = resolve; }));
  const pending = chooseResume(first, "matches", 1024);
  vi.stubGlobal("fetch", async () => Response.json({ contact: { fullName: "Riley Fox" } }));
  await chooseResume(second, "details", 1024);
  finish(new Response(null, { status: 422 }));
  await pending;
  expect(resumeSession().file).toBe(second);
  expect(resumeSession().contact?.fullName).toBe("Riley Fox");
  expect(resumeSession().error).toBeUndefined();
});

test("a temporary outage keeps the file available for manual entry", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await chooseResume(first, "matches", 1024);
  expect(resumeSession().file).toBe(first);
  expect(resumeSession().error).toBeTruthy();
  expect(resumeSession().reading).toBeUndefined();
});

test("another place compares the same file again, and a late answer for the old place is ignored", async () => {
  const sent: (FormDataEntryValue | null)[] = [];
  const answers: ((value: Response) => void)[] = [];
  vi.stubGlobal("fetch", (_url: string, { body }: { body: FormData }) => {
    sent.push(body.get("place"));
    return new Promise<Response>((resolve) => { answers.push(resolve); });
  });
  await choosePlace("Nepal", 1024);
  expect(sent).toEqual([]);
  const nepal = chooseResume(first, "matches", 1024);
  const us = choosePlace("United States", 1024);
  expect(sent).toEqual(["Nepal", "United States"]);
  answers[1](Response.json({ contact: {}, matches: [], open: 12 }));
  await us;
  answers[0](Response.json({ contact: {}, matches: [], open: 18 }));
  await nepal;
  expect(resumeSession()).toMatchObject({ file: first, place: "United States", result: { open: 12 }, reading: undefined });
  const anywhere = choosePlace(undefined, 1024);
  expect(sent[2]).toBeNull();
  answers[2](Response.json({ contact: {}, matches: [], open: 33 }));
  await anywhere;
  expect(resumeSession()).toMatchObject({ place: undefined, result: { open: 33 } });
});

test("the place and the roles applied to stay when the file is replaced", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ contact: {} }));
  await choosePlace("Nepal", 1024);
  markApplied("job-1");
  markApplied("job-2");
  await chooseResume(second, "details", 1024);
  expect(resumeSession()).toMatchObject({ file: second, place: "Nepal", applied: ["job-1", "job-2"] });
});
