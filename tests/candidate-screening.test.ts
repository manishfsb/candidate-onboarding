import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/interview/feedback/[token]/resume/route";
import FeedbackPage from "@/app/interview/feedback/[token]/page";
import { BackgroundPanel } from "@/features/dashboard/panel";
import { CandidateScreening } from "@/features/interview/candidate-screening";
import { ScreeningDialog } from "@/features/interview/screening-dialog";
import { loadRound } from "@/features/interview/store";
import { ScreeningPanel } from "@/features/screening/panel";
import { readStoredFile } from "@/lib/adapters/storage";
import { migrate, openLocal, type Db } from "@/lib/db";
import { seedDemo } from "./helpers/demo";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/adapters/storage", async (original) => ({ ...(await original<object>()), readStoredFile: vi.fn() }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [APP, OTHER, INTERVIEW] = [uuid(205), uuid(201), uuid(305)];
let db: Db;

const round = async () => (await loadRound(db, INTERVIEW))!;
const resume = async (token: string) => GET(new Request("http://x"), { params: Promise.resolve({ token }) });
const pageOf = async () => (await FeedbackPage({ params: Promise.resolve({ token: (await round()).i.interviewer_token }) } as never)) as React.ReactElement<{ screening: unknown }>;

beforeAll(async () => {
  for (const key of ["DATABASE_URL", "GOOGLE_REFRESH_TOKEN", "SLACK_BOT_TOKEN", "DEMO_INBOX", "ANTHROPIC_API_KEY", "FIREFLIES_API_KEY"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
  vi.stubGlobal("__db", Promise.resolve(db));
});

beforeEach(async () => {
  vi.mocked(readStoredFile).mockReset().mockResolvedValue(Buffer.from("the resume"));
  await db.query("truncate interviewers, candidates cascade");
  await seedDemo(db);
  await db.query("update applications set status = 'in_interview' where id = $1", [APP]);
  await db.query("update interviews set status = 'confirmed' where id = $1", [INTERVIEW]);
});

describe("the resume behind the interviewer's link", () => {
  it("is the file of their own candidate, without signing in", async () => {
    const [{ resume_path }] = await db.query<{ resume_path: string }>("select resume_path from applications where id = $1", [APP]);
    const response = await resume((await round()).i.interviewer_token);
    expect([response.status, await response.text()]).toEqual([200, "the resume"]);
    expect(readStoredFile).toHaveBeenCalledExactlyOnceWith(resume_path);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("does not open with a wrong link, the candidate's own link or an application's id", async () => {
    for (const token of ["wrong", "", APP, OTHER, INTERVIEW, (await round()).i.candidate_token]) expect((await resume(token)).status).toBe(404);
    expect(readStoredFile).not.toHaveBeenCalled();
  });

  it.each([["interviews", "cancelled", INTERVIEW], ["applications", "rejected", APP]])("closes with the interview: %s %s", async (table, status, id) => {
    expect((await pageOf()).props.screening).toBeTruthy();
    await db.query(`update ${table} set status = $2 where id = $1`, [id, status]);
    expect((await resume((await round()).i.interviewer_token)).status).toBe(404);
    expect((await pageOf()).props.screening).toBeFalsy();
  });
});

describe("the view", () => {
  it("has the button, and links only to the interviewer's own copy of the file", async () => {
    const { i } = await round();
    const dialog = await CandidateScreening({ interview: i });
    const html = renderToStaticMarkup(createElement(ScreeningDialog, { ...(dialog.props as Parameters<typeof ScreeningDialog>[0]) }, null));
    expect(html).toContain("Candidate Screening");
    expect(html).toContain(`href="/interview/feedback/${i.interviewer_token}/resume"`);
    expect(html).not.toContain("/api/admin");
    expect(html).not.toContain("<iframe"); // Loaded only when someone looks.
  });

  it("shows the screening, the background, the skills and the highlights", async () => {
    const [{ result, score }] = await db.query<{ result: { skills: string[]; achievements: string[] }; score: number }>(
      "select result, score from screenings where application_id = $1 order by id desc limit 1", [APP]);
    expect(renderToStaticMarkup(await ScreeningPanel({ applicationId: APP, readOnly: true }))).toContain(`${score} of 100`);
    const background = renderToStaticMarkup(await BackgroundPanel({ applicationId: APP }));
    for (const text of ["Background", "Skills", "Highlights", result.skills[0]]) expect(background).toContain(text);
  });

  it("offers an interviewer no button to start a screening", async () => {
    await db.query("delete from screenings where application_id = $1", [APP]);
    await db.query("update applications set screening_state = 'failed', screening_error = 'Timeout' where id = $1", [APP]);
    const html = async (readOnly: boolean) => renderToStaticMarkup(await ScreeningPanel({ applicationId: APP, readOnly }));
    expect(await html(false)).toContain("Try again");
    expect(await html(true)).toContain("Screening failed.");
    expect(await html(true)).not.toContain("<button");
  });
});
