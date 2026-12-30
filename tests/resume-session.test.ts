import { afterEach, expect, test, vi } from "vitest";
import { choosePlace, chooseResume, findMatches, markApplied, newResume, resumeSession } from "@/features/portal/resume-session";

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

const facts = { facts: { R1: "Analyst at Brightwater" }, years: 2, ranking: ["job-1"] };
const reading = { contact: { fullName: "Maya Chen" }, facts, isMock: true };

/** Holds every request until the test answers it. */
function server() {
  const sent: string[] = [];
  const answers: ((value: Response) => void)[] = [];
  vi.stubGlobal("fetch", (url: string, { body }: { body: FormData }) => {
    sent.push(`${url.split("/").at(-1)} ${body.has("resume") ? "file" : body.get("place") ?? "anywhere"}`);
    return new Promise<Response>((resolve) => { answers.push(resolve); });
  });
  return { sent, answers };
}

test("a pending read and its matches stay available across page visits", async () => {
  const { sent, answers } = server();
  const pending = chooseResume(first, "matches", 1024);
  expect(resumeSession()).toMatchObject({ file: first, reading: true });
  answers[0](Response.json(reading));
  await vi.waitFor(() => expect(sent).toEqual(["facts file", "matches anywhere"]));
  // The application form can already use the details.
  expect(resumeSession()).toMatchObject({ contact: reading.contact, reading: undefined, comparing: true });
  markApplied("job-1");
  answers[1](Response.json({ matches: [], open: 33 }));
  await pending;
  expect(resumeSession()).toMatchObject({ comparing: undefined, results: { "": { open: 33 } }, applied: ["job-1"] });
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

test("another place never reads the file again, and a place seen before needs no request", async () => {
  const { sent, answers } = server();
  await choosePlace("Nepal");
  const pending = chooseResume(first, "matches", 1024);
  await choosePlace("India"); // While the file is read, the place is only noted.
  answers[0](Response.json(reading));
  await vi.waitFor(() => expect(sent).toEqual(["facts file", "matches India"]));
  const us = choosePlace("United States");
  answers[2](Response.json({ matches: [], open: 12 }));
  await us;
  answers[1](Response.json({ matches: [], open: 5 })); // Too late.
  await pending;
  expect(resumeSession().results).toEqual({ "United States": { matches: [], open: 12 } });
  const anywhere = choosePlace(undefined);
  expect(resumeSession().comparing).toBe(true);
  await choosePlace("United States");
  answers[3](Response.json({ matches: [], open: 33 }));
  await anywhere;
  expect(resumeSession()).toMatchObject({ place: "United States", comparing: false });
  expect(sent).toEqual(["facts file", "matches India", "matches United States", "matches anywhere"]);
});

test("a failed comparison keeps the file and details, and can be tried again", async () => {
  const { sent, answers } = server();
  const pending = chooseResume(first, "matches", 1024);
  answers[0](Response.json(reading));
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  answers[1](new Response(null, { status: 503 }));
  await pending;
  expect(resumeSession()).toMatchObject({ file: first, contact: reading.contact, matchError: expect.any(String) });
  expect(resumeSession().error).toBeUndefined();
  const again = findMatches(1024);
  expect(sent[2]).toBe("matches anywhere");
  answers[2](new Response(null, { status: 400 }));
  await again;
  void findMatches(1024);
  expect(sent[3]).toBe("facts file");
});

test("the place and the roles applied to stay when the file is replaced", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ contact: {} }));
  await choosePlace("Nepal");
  markApplied("job-1");
  markApplied("job-2");
  await chooseResume(second, "details", 1024);
  expect(resumeSession()).toMatchObject({ file: second, place: "Nepal", applied: ["job-1", "job-2"] });
});
