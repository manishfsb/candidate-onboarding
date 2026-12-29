import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { calendar } from "@/lib/adapters/calendar";
import { buildEmail, sendEmail } from "@/lib/adapters/messages";
import { config } from "@/lib/config";
import { hmacSha256 } from "@/lib/crypto";
import { isDuplicate, isOverlap, migrate, openLocal, splitSql, type Db } from "@/lib/db";
import { seed } from "@/lib/db/seed";
import { deliverTo, withoutTag } from "@/lib/demo-inbox";
import { startScreening } from "@/lib/start-screening";
import { ONBOARDING_CHECKS, STATUSES, transition, type Status } from "@/lib/status";
import { sameMeeting } from "@/lib/adapters/notetaker";
import { handleOnce, verifyFireflies, verifySlack } from "@/lib/webhooks";
import { seedDemo } from "./helpers/demo";

const app = (n: number) => `00000000-0000-4000-8000-${String(200 + n).padStart(12, "0")}`;
const human = { type: "human", name: "Rachel Stone" } as const;
const ai = { type: "ai", name: "Claude" } as const;
const system = { type: "system", name: "System" } as const;
const KEYS = [
  "DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "ANTHROPIC_API_KEY", "SLACK_BOT_TOKEN",
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN", "FIREFLIES_API_KEY",
];

let db: Db;
beforeAll(async () => {
  for (const key of KEYS) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
  await seedDemo(db);
  (globalThis as unknown as { __db: Promise<Db> }).__db = Promise.resolve(db);
});

/** Runs a test inside a transaction that is always undone. */
async function undone(fn: (t: Db) => Promise<void>) {
  const undo = new Error("undo");
  await db
    .tx(async (t) => {
      await fn(t);
      throw undo;
    })
    .catch((error) => {
      if (error !== undo) throw error;
    });
}

const statusOf = async (t: Db, id: string) =>
  (await t.query<{ status: Status }>("select status from applications where id = $1", [id]))[0].status;

it("adds the newest columns to a database that already has the older ones", async () => {
  const old = await openLocal();
  await migrate(old);
  await old.query("alter table jobs drop column ai_fields");
  await old.query("delete from app_migrations where name = '20261228190000_job_ai_fields.sql'");
  await migrate(old);
  const columns = await old.query<{ name: string }>("select column_name as name from information_schema.columns where table_name = 'jobs'");
  expect(columns.map(({ name }) => name)).toEqual(expect.arrayContaining(["pay", "why_niural", "ai_fields"]));
});

describe("database", () => {
  it("can be set up twice without changing anything", async () => {
    await migrate(db);
    expect(await seed(db)).toBe(false);
  });

  it("has a seeded candidate at every status, with matching history", async () => {
    const rows = await db.query<{ status: Status; last: Status }>(
      `select status, (select to_status from status_history h
                       where h.application_id = a.id order by id desc limit 1) as last
       from applications a`,
    );
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(STATUSES.filter((s) => s !== "withdrawn")));
    for (const row of rows) expect(row.last).toBe(row.status);
  });

  it("refuses a second application for the same role", async () => {
    const insert = db.query(
      `insert into applications (candidate_id, job_id, linkedin_url, resume_path, resume_filename, resume_mime)
       select candidate_id, job_id, linkedin_url, resume_path, resume_filename, resume_mime
       from applications where id = $1`,
      [app(1)],
    );
    await expect(insert).rejects.toSatisfy((e) => isDuplicate(e, "one_application_per_role"));
  });

  it("has row-level security on every table", async () => {
    const open = await db.query(
      `select relname from pg_class
       where relkind = 'r' and relnamespace = 'public'::regnamespace and not relrowsecurity`,
    );
    expect(open).toEqual([]);
  });

  it("splits SQL without breaking function bodies, quotes or comments", () => {
    expect(splitSql("a 'x;y'; -- note; it's fine\nb $$ c; d; $$ e;")).toEqual(["a 'x;y'", "b $$ c; d; $$ e"]);
  });
});

describe("double-booking protection", () => {
  const shift = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);

  const firstHold = async (t: Db) =>
    (
      await t.query<{ id: string; interviewer_id: string; starts_at: Date; ends_at: Date }>(
        "select * from interview_slots where status = 'held' order by starts_at limit 1",
      )
    )[0];

  const offerToTom = async (t: Db, interviewerId: string, start: Date, end: Date) => {
    const [interview] = await t.query<{ id: string }>(
      `insert into interviews (application_id, interviewer_id, candidate_token, interviewer_token)
       values ($1, $2, 'c', 'i') returning id`,
      [app(4), interviewerId],
    );
    await t.query(
      "insert into interview_slots (interview_id, interviewer_id, starts_at, ends_at) values ($1, $2, $3, $4)",
      [interview.id, interviewerId, start, end],
    );
  };

  it("refuses a time that partly overlaps another candidate's hold", async () => {
    const hold = await firstHold(db);
    await expect(
      db.tx((t) => offerToTom(t, hold.interviewer_id, shift(hold.starts_at, 30), shift(hold.ends_at, 30))),
    ).rejects.toSatisfy(isOverlap);
  });

  it("allows back-to-back times", () =>
    undone(async (t) => {
      const hold = await firstHold(t);
      await offerToTom(t, hold.interviewer_id, hold.ends_at, shift(hold.ends_at, 45));
    }));

  it("allows the time once the hold is released", () =>
    undone(async (t) => {
      const hold = await firstHold(t);
      await t.query("update interview_slots set status = 'released' where id = $1", [hold.id]);
      await offerToTom(t, hold.interviewer_id, hold.starts_at, hold.ends_at);
    }));

  it("allows only one confirmed time per interview", async () => {
    await expect(
      db.tx((t) => t.query("update interview_slots set status = 'confirmed' where status = 'held'")),
    ).rejects.toSatisfy((e) => isDuplicate(e, "one_confirmed_slot_per_interview"));
  });
});

describe("status changes", () => {
  it("records who changed the status and why", () =>
    undone(async (t) => {
      await transition(t, { applicationId: app(2), to: "shortlisted", actor: human, reason: "Great portfolio" });
      expect(await statusOf(t, app(2))).toBe("shortlisted");
      const [last] = await t.query(
        "select from_status, actor_name, reason from status_history where application_id = $1 order by id desc limit 1",
        [app(2)],
      );
      expect(last).toEqual({ from_status: "screened", actor_name: "Rachel Stone", reason: "Great portfolio" });
    }));

  it("ignores a repeat of the same change", () =>
    undone(async (t) => {
      const count = async () =>
        (await t.query("select 1 from status_history where application_id = $1", [app(9)])).length;
      const before = await count();
      const result = await transition(t, { applicationId: app(9), to: "onboarded", actor: system });
      expect(result.changed).toBe(false);
      expect(await count()).toBe(before);
    }));

  it.each([
    ["skipping stages", 1, "offer", human, "note", /Cannot move/],
    ["AI rejecting someone", 2, "rejected", ai, "low score", /cannot be done by: ai/],
    ["AI making an offer", 6, "offer", ai, "good", /cannot be done by: ai/],
    ["a person overriding without a note", 2, "shortlisted", human, "  ", /note is required/],
    ["an offer before the interview happened", 5, "offer", human, "note", /0 of 1 interview rounds/],
    ["withdrawing after signing without a note", 8, "rejected", human, "", /note is required/],
    ["a failed check withdrawing someone by itself", 8, "rejected", system, "Check failed", /cannot be done by: system/],
    ["AI withdrawing a signed hire", 8, "rejected", ai, "note", /cannot be done by: ai/],
    ["a person skipping the onboarding checks", 8, "onboarded", human, "note", /cannot be done by: human/],
    ["onboarding before the checks", 8, "onboarded", system, "", /0 of 4 onboarding checks/],
  ] as const)("refuses %s", async (_name, n, to, actor, reason, message) => {
    await expect(transition(db, { applicationId: app(n), to, actor, reason })).rejects.toThrow(message);
  });

  it("lets a person withdraw a signed hire with a note", () =>
    undone(async (t) => {
      await transition(t, { applicationId: app(8), to: "rejected", actor: human, reason: "Could not confirm the right to work" });
      expect(await statusOf(t, app(8))).toBe("rejected");
    }));

  it("onboards only someone who joined Slack and whose latest checks are all clear", () =>
    undone(async (t) => {
      const record = (check: string, result: string) =>
        t.query("insert into onboarding_check_results (application_id, check_id, result, recorded_by) values ($1, $2, $3, 'Rachel Stone')", [app(8), check, result]);
      const onboard = () => transition(t, { applicationId: app(8), to: "onboarded", actor: system });
      await t.query("insert into onboarding (application_id, joined_at) values ($1, now())", [app(8)]);
      await expect(onboard()).rejects.toThrow(/0 of 4/); // joining Slack is not enough
      for (const check of ONBOARDING_CHECKS) await record(check, "cleared");
      await record("lunch", "cleared"); // not a required check
      await record("background", "failed"); // changed later
      await expect(onboard()).rejects.toThrow(/3 of 4/);
      await record("background", "open");
      await expect(onboard()).rejects.toThrow(/3 of 4/);
      await record("background", "cleared");
      await t.query("update onboarding set joined_at = null where application_id = $1", [app(8)]);
      await expect(onboard()).rejects.toThrow(/not joined Slack/);
      expect(await statusOf(t, app(8))).toBe("offer_signed");
      await t.query("update onboarding set joined_at = now() where application_id = $1", [app(8)]);
      expect(await onboard()).toEqual({ changed: true, from: "offer_signed" });
    }));

  describe("and the job", () => {
    const jobOf = async (t: Db, n: number) => (await t.query<{ id: string; status: string }>(
      "select j.id, j.status from jobs j join applications a on a.job_id = j.id where a.id = $1", [app(n)]))[0];
    const candidate = { type: "candidate", name: "Candidate" } as const;
    const sign = (t: Db, n = 7) => transition(t, { applicationId: app(n), to: "offer_signed", actor: candidate });
    const withdraw = (t: Db, n = 7) => transition(t, { applicationId: app(n), to: "rejected", actor: human, reason: "Took another job" });
    const finish = async (t: Db, n = 7) => {
      await t.query("insert into onboarding (application_id, joined_at) values ($1, now()) on conflict (application_id) do update set joined_at = now()", [app(n)]);
      for (const check of ONBOARDING_CHECKS)
        await t.query("insert into onboarding_check_results (application_id, check_id, result, recorded_by) values ($1, $2, 'cleared', 'Rachel Stone')", [app(n), check]);
      await transition(t, { applicationId: app(n), to: "onboarded", actor: system });
    };
    /** Only the candidate under test, on an open job. */
    const alone = async (t: Db) => {
      const { id } = await jobOf(t, 7);
      await t.query("delete from status_history where application_id in (select id from applications where job_id = $1 and id <> $2 and status in ('offer_signed', 'onboarded'))", [id, app(7)]);
      await t.query("update applications set status = 'rejected' where job_id = $1 and id <> $2 and status in ('offer_signed', 'onboarded')", [id, app(7)]);
      await t.query("update jobs set status = 'open' where id = $1", [id]);
      return id;
    };

    it("pauses when an offer is signed, and closes when that person is onboarded", () => undone(async (t) => {
      await alone(t);
      await sign(t);
      expect((await jobOf(t, 7)).status).toBe("paused");
      await finish(t);
      expect((await jobOf(t, 7)).status).toBe("closed");
    }));

    it("stays open when the settings say so", () => undone(async (t) => {
      const job = await alone(t);
      await t.query("update jobs set slug = slug || '-old' where slug = $1", [config.keepOpenJobs[0]]);
      await t.query("update jobs set slug = $2 where id = $1", [job, config.keepOpenJobs[0]]);
      await sign(t);
      expect((await jobOf(t, 7)).status).toBe("open");
      await finish(t);
      expect((await jobOf(t, 7)).status).toBe("open");
    }));

    it("is not opened by a withdrawal when the settings leave it alone", () => undone(async (t) => {
      const job = await alone(t);
      await t.query("update jobs set slug = slug || '-old' where slug = $1", [config.keepOpenJobs[0]]);
      await t.query("update jobs set slug = $2, status = 'paused' where id = $1", [job, config.keepOpenJobs[0]]);
      await sign(t);
      await withdraw(t);
      expect((await jobOf(t, 7)).status).toBe("paused");
    }));

    it("stays paused while a check is missing", () => undone(async (t) => {
      await alone(t);
      await sign(t);
      await expect(transition(t, { applicationId: app(7), to: "onboarded", actor: system })).rejects.toThrow(/0 of 4/);
      expect((await jobOf(t, 7)).status).toBe("paused");
    }));

    it("opens again when the hire withdraws, unless someone else has signed", () => undone(async (t) => {
      const job = await alone(t);
      await sign(t);
      await withdraw(t);
      expect((await jobOf(t, 7)).status).toBe("open");

      await t.query("update applications set status = 'offer' where id = $1", [app(7)]);
      await t.query("update applications set job_id = $2, status = 'offer_signed' where id = $1", [app(8), job]);
      await sign(t);
      await withdraw(t);
      expect((await jobOf(t, 7)).status).toBe("paused");
      await withdraw(t, 8);
      expect((await jobOf(t, 7)).status).toBe("open");
    }));

    it("is not opened or paused again once it is closed", () => undone(async (t) => {
      const job = await alone(t);
      await t.query("update jobs set status = 'closed' where id = $1", [job]);
      await sign(t);
      expect((await jobOf(t, 7)).status).toBe("closed");
      await withdraw(t);
      expect((await jobOf(t, 7)).status).toBe("closed");
    }));

    it("is left alone by every other change", () => undone(async (t) => {
      const before = await jobOf(t, 2);
      await transition(t, { applicationId: app(2), to: "shortlisted", actor: human, reason: "Great portfolio" });
      await transition(t, { applicationId: app(2), to: "rejected", actor: human, reason: "Not now" });
      expect(await jobOf(t, 2)).toEqual(before);
    }));
  });

  it("allows an offer once all rounds are completed", () =>
    undone(async (t) => {
      await transition(t, { applicationId: app(6), to: "offer", actor: human, reason: "Hire" });
      expect(await statusOf(t, app(6))).toBe("offer");
    }));
});

describe("offers", () => {
  it.each([
    ["editing a sent letter", "update offers set letter_text = 'x' where status = 'sent'", /cannot be edited/],
    ["changing a signed offer", "update offers set signer_ip = 'x' where status = 'signed'", /cannot be changed/],
    [
      "signing without an IP address",
      "update offers set status = 'signed', signed_at = now(), signature_name = 'L' where status = 'sent'",
      /check constraint/,
    ],
    [
      "sending without a review",
      `insert into offers (application_id, status, terms, letter_text, letter_hash, sign_token, sent_at)
       select id, 'sent', '{}', 'a', 'b', 'c', now() from applications where status = 'applied'`,
      /check constraint/,
    ],
  ])("refuses %s", async (_name, sql, message) => {
    await expect(db.tx((t) => t.query(sql))).rejects.toThrow(message);
  });
});

describe("messages", () => {
  const google = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"];
  const email = { to: "a@example.com", subject: "Hi", text: "Hello" };
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const key of google) vi.stubEnv(key, "");
  });

  it("sends the same message once", async () => {
    expect(await sendEmail({ ...email, dedupeKey: "t1" })).toBe("sent");
    expect(await sendEmail({ ...email, dedupeKey: "t1" })).toBe("duplicate");
  });

  it("records a failure and allows a retry", async () => {
    for (const key of google) vi.stubEnv(key, "x");
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    await expect(sendEmail({ ...email, dedupeKey: "t2" })).rejects.toThrow(/503/);
    vi.stubGlobal("fetch", async () => Response.json({ access_token: "x", expires_in: 3600 }));
    expect(await sendEmail({ ...email, dedupeKey: "t2" })).toBe("sent");
    expect(await sendEmail({ ...email, dedupeKey: "t2" })).toBe("duplicate");
  });

  it("does not let an address or subject add extra headers", () => {
    expect(() => buildEmail("a@example.com\r\nBcc: b@example.com", "Hi", "x")).toThrow(/Invalid/);
    expect(buildEmail("a@example.com", "Hi\r\nBcc: b@example.com", "x")).not.toMatch(/^Bcc/m);
    expect(() => buildEmail(email.to, email.subject, email.text, "<p>Hello</p>", {
      "image\r\nBcc: b@example.com": Buffer.alloc(1),
    })).toThrow(/Invalid inline image ID/);
  });

  it("adds a PDF after the message, with a safe file name", () => {
    const pdf = Buffer.from("%PDF-1.7 test");
    const raw = buildEmail(email.to, email.subject, email.text, "<p>Hello</p>", undefined, { filename: 'Offer "letter"\r\nBcc: x@example.com - Zoë.pdf', pdf });
    expect(raw).not.toMatch(/^Bcc/m);
    const [, message, file, end] = raw.split("--niural-mixed");
    expect(message).toContain("multipart/alternative");
    expect(file).toContain("Content-Type: application/pdf");
    expect(file).toContain("Content-Disposition: attachment;");
    expect(file).toContain("Zo%C3%AB.pdf");
    expect(Buffer.from(file.split("\r\n\r\n")[1], "base64").equals(pdf)).toBe(true);
    expect(end.trim()).toBe("--");
  });

  it("puts the Niural header on every email and marks it as important", async () => {
    for (const key of google) vi.stubEnv(key, "x");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const body = String(init.body);
      if (body.startsWith("{")) sent.push(Buffer.from(JSON.parse(body).raw, "base64url").toString());
      return Response.json({ access_token: "x", expires_in: 3600 });
    });
    const text = "Dear <b>A</b>,\n\nLine one\nLine two: https://example.com/a?b=1&c=2";
    await sendEmail({ ...email, text, dedupeKey: "t3" });
    await sendEmail({ ...email, html: "<p>Designed</p>", dedupeKey: "t4" });
    expect(sent).toHaveLength(2);
    const html = sent.map((raw) => {
      expect(raw).toMatch(/^Importance: high\r$/m);
      for (const image of ["wave-left", "logomark", "wave-right"]) expect(raw).toContain(`Content-ID: <${image}@portal.local>`);
      const part = raw.split("Content-Type: text/html")[1].split("\r\n\r\n")[1];
      return Buffer.from(part, "base64").toString();
    });
    for (const page of html) expect(page.match(/>Niural<\/span>/g)).toHaveLength(1);
    expect(html[0]).toContain('Dear &lt;b&gt;A&lt;/b&gt;,</p><p style="margin:0 0 16px">Line one<br>Line two: <a href="https://example.com/a?b=1&amp;c=2">');
    expect(html[1]).toContain("<p>Designed</p>");
  });

  it("keeps text-only mail compatible and places optional HTML after the fallback", () => {
    const plain = buildEmail(email.to, email.subject, email.text);
    expect(plain).toContain("Content-Type: text/plain");
    expect(plain).not.toContain("multipart/");
    const html = "<strong>Hello</strong>";
    const raw = buildEmail(email.to, email.subject, email.text, html);
    const boundary = raw.match(/multipart\/alternative; boundary="([^"]+)"/)?.[1];
    expect(boundary).toBeTruthy();
    const parts = raw.split(`--${boundary}`);
    expect(parts).toHaveLength(4);
    expect(parts[1]).toContain("Content-Type: text/plain");
    expect(parts[2]).toContain("Content-Type: text/html");
    expect(parts[3].trim()).toBe("--");
    const decode = (part: string) => Buffer.from(part.split("\r\n\r\n")[1], "base64").toString();
    expect(decode(parts[1])).toBe(email.text);
    expect(decode(parts[2])).toBe(html);
  });
});

describe("webhooks", () => {
  it("handles an event once, and again only after a failure", async () => {
    const event = { provider: "test", id: "1", payload: {} };
    const handle = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(undefined);
    await expect(handleOnce(db, event, handle)).rejects.toThrow("down");
    expect(await handleOnce(db, event, handle)).toBe("processed");
    expect(await handleOnce(db, event, handle)).toBe("duplicate");
    expect(handle).toHaveBeenCalledTimes(2);
  });

  it("checks signatures", () => {
    vi.stubEnv("FIREFLIES_WEBHOOK_SECRET", "s");
    vi.stubEnv("SLACK_SIGNING_SECRET", "s");
    expect(verifyFireflies("{}", `sha256=${hmacSha256("s", "{}")}`)).toBe(true);
    expect(verifyFireflies("{ }", `sha256=${hmacSha256("s", "{}")}`)).toBe(false);
    expect(sameMeeting("https://meet.google.com/abc-defg-hij?authuser=0", "https://meet.google.com/abc-defg-hij")).toBe(true);
    expect(sameMeeting("https://meet.google.com/abc-defg-hij", "https://meet.google.com/xyz-defg-hij")).toBe(false);
    expect(sameMeeting(null, null)).toBe(false);
    const now = String(Math.floor(Date.now() / 1000));
    const old = String(Number(now) - 600);
    expect(verifySlack("{}", now, `v0=${hmacSha256("s", `v0:${now}:{}`)}`)).toBe(true);
    expect(verifySlack("{}", old, `v0=${hmacSha256("s", `v0:${old}:{}`)}`)).toBe(false);
    expect(verifySlack("{}", now, null)).toBe(false);
  });
});

describe("start screening", () => {
  it("saves a failure on the application, and leaves finished ones alone", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await startScreening(app(2))).toBe("skipped");
    await db.query("update applications set resume_path = 'missing/resume.pdf' where id = $1", [app(1)]);
    expect(await startScreening(app(1))).toBe("failed");
    const [row] = await db.query<{ screening_error: string }>(
      "select screening_error from applications where id = $1",
      [app(1)],
    );
    expect(row.screening_error).toMatch(/could not be opened/);
  });
});

describe("calendar guests", () => {
  const google = async (event: object, call: () => Promise<unknown>) => {
    const sent: { method: string; url: string; body: Record<string, unknown> }[] = [];
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "x");
    vi.stubEnv("DEMO_INBOX", "me@gmail.com");
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      if (String(url).includes("/events") && init.method) sent.push({ method: init.method, url, body: JSON.parse(String(init.body)) });
      return Response.json({ access_token: "t", expires_in: 3600, id: "e", status: "confirmed", hangoutLink: "https://meet.example.com/x", ...event });
    }));
    try {
      return { result: await call(), sent };
    } finally {
      vi.unstubAllGlobals();
      for (const key of ["DEMO_INBOX", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "");
      (globalThis as unknown as { __db: Promise<Db> }).__db = Promise.resolve(db);
    }
  };
  const text = { title: "Interview", description: "Hello" };

  it("adds a guest with a Yes only when asked to", async () => {
    const at = { start: new Date(), end: new Date() };
    const { sent } = await google({}, () => calendar().createInterview(null, {
      key: "k", ...text, ...at, attendees: [{ email: "amy@example.com" }, { email: "rachel@work.com", accepted: true }],
    }));
    expect(sent[0].body.attendees).toEqual([{ email: "me+amy@gmail.com" }, { email: "rachel@work.com", responseStatus: "accepted" }]);
  });

  it("adds one more guest once and keeps the other answers", async () => {
    const rachel = { email: "rachel@work.com", responseStatus: "accepted" };
    const add = () => calendar().addGuest(null, "e", { email: "amy@example.com", ...text });
    const first = await google({ attendees: [rachel] }, add);
    expect(first.result).toEqual({ meetLink: "https://meet.example.com/x" });
    expect(first.sent).toEqual([expect.objectContaining({
      method: "PATCH", url: expect.stringContaining("sendUpdates=all"),
      body: expect.objectContaining({ summary: "Interview", attendees: [rachel, { email: "me+amy@gmail.com" }] }),
    })]);
    expect((await google({ attendees: [rachel, { email: "me+amy@gmail.com" }] }, add)).sent).toEqual([]);
    await expect(google({ status: "cancelled" }, add)).rejects.toThrow(/deleted in Google/);
  });
});

describe("demo inbox", () => {
  it("sends mail for made-up addresses to one real inbox and leaves real addresses alone", () => {
    vi.stubEnv("DEMO_INBOX", "me@gmail.com");
    expect(deliverTo("amy.lee@example.com")).toBe("me+amy.lee@gmail.com");
    expect(deliverTo("amy+x@jobs.example.org")).toBe("me+amy-x@gmail.com");
    for (const real of ["amy@gmail.com", "amy@notexample.com", "amy@example.company"]) expect(deliverTo(real)).toBe(real);
    vi.stubEnv("DEMO_INBOX", "");
    expect(deliverTo("amy.lee@example.com")).toBe("amy.lee@example.com");
  });

  it("drops the tag from Gmail addresses only", () => {
    expect(withoutTag("Me+amy@gmail.com")).toBe("me@gmail.com");
    expect(withoutTag("me+amy@work.com")).toBe("me+amy@work.com");
  });

  it("reads a guest's answer from their own or plain address, never from another guest", async () => {
    vi.stubEnv("DEMO_INBOX", "me@gmail.com");
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "x");
    const answerFrom = async (event: object) => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ access_token: "t", expires_in: 3600, id: "e", status: "confirmed", ...event })));
      return calendar().rsvp(null, "e", "amy@example.com");
    };
    const amy = { email: "me+amy@gmail.com", responseStatus: "needsAction" };
    try {
      expect(await answerFrom({ attendees: [amy, { email: "me+marcus@gmail.com", responseStatus: "accepted" }] })).toBe("needs_action");
      expect(await answerFrom({ attendees: [amy, { email: "me@gmail.com", responseStatus: "accepted" }] })).toBe("accepted");
      expect(await answerFrom({ attendees: [{ ...amy, responseStatus: "declined" }] })).toBe("declined");
      expect(await answerFrom({ status: "cancelled" })).toBe("cancelled");
    } finally {
      vi.unstubAllGlobals();
      for (const key of ["DEMO_INBOX", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "");
      (globalThis as unknown as { __db: Promise<Db> }).__db = Promise.resolve(db);
    }
  });
});
