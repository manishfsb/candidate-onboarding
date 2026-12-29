import { compose } from "@/features/scheduling/emails";
import { sendEmail, sendSlack, type SendResult } from "@/lib/adapters/messages";
import { addToChannel, findSlackAccount, findSlackUser, privateChannel, slackApi } from "@/lib/adapters/slack";
import { config, isLive } from "@/lib/config";
import { newToken } from "@/lib/crypto";
import { getDb, type Db } from "@/lib/db";
import { deliverTo } from "@/lib/demo-inbox";
import { ONBOARDING_CHECKS, transition, type OnboardingCheck } from "@/lib/status";
import { longDate, offerConfig } from "@/features/offer/config";
import { CHECKS, teamChannel } from "./content";
import { asTasks, findHire, type FirstTasks, type NewHire, type Result } from "./store";
import { writeFirstTasks, writeWelcome } from "./welcome";

export class OnboardingError extends Error {}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const pageLink = (token: string) => `${config.appUrl()}/onboarding/${token}`;
const profileLink = (id: string) => `${config.appUrl()}/admin/candidates/${id}`;
const STUCK = `${offerConfig.stuckMinutes} minutes`;
/** How long we keep looking for a withdrawn person who may still use the invite link. */
const WATCH_WITHDRAWN = "30 days";

/** True once the message has really gone out. "duplicate" can also mean that another run is still sending it. */
async function delivered(db: Db, key: string, send: Promise<SendResult>): Promise<boolean> {
  if ((await send) === "sent") return true;
  const [row] = await db.query<{ status: string; stuck: boolean }>(
    `select status, attempted_at < now() - interval '${STUCK}' as stuck from messages where dedupe_key = $1`, [key]);
  if (row?.status === "sent") return true;
  if (row?.stuck) throw new Error("the app stopped while sending, so it may or may not have arrived. Ask them, then choose Try again");
  return false;
}

function tellHr(db: Db, key: string, text: string, applicationId?: string) {
  const channel = process.env.SLACK_HR_CHANNEL?.trim();
  if (!channel && isLive.slack()) throw new Error("SLACK_HR_CHANNEL is empty");
  return delivered(db, key, sendSlack({ to: channel || "hr-channel", text, dedupeKey: key, applicationId }));
}

function inviteEmail(h: NewHire, to: string, page: string) {
  const link = process.env.SLACK_INVITE_LINK?.trim();
  // A real email must never carry a mock link.
  if (isLive.google() && !isLive.slack()) throw new Error("Slack is not connected yet, so the invite is on hold");
  if (isLive.slack() && !/^https:\/\/join\.slack\.com\//.test(link ?? "")) throw new Error("SLACK_INVITE_LINK is empty or not a Slack link");
  return compose({
    subject: "Join Niural on Slack",
    name: h.name,
    before: [
      `Welcome to Niural! Your offer for the ${h.hire.title} role is signed, and your start date is ${longDate(h.hire.startDate)}.`,
      `The next step is our Slack workspace. Please join with this email address, so we recognize you: ${to}`,
    ],
    button: { label: "Join Slack", url: (isLive.slack() && link) || page },
    after: [
      "After you join, our onboarding bot will send you a welcome message with a link to your onboarding page.",
      "Your team's channels open when your onboarding checks are complete.",
    ],
  });
}

/** What happened while a service was mocked does not count once it is connected. The old messages stay in the outbox. */
async function forgetMocks(db: Db, id: string) {
  await db.tx(async (t) => {
    await t.query("select 1 from applications where id = $1 for update", [id]);
    const drop = (keys: string[]) => t.query(
      "update messages set dedupe_key = dedupe_key || ':mock:' || id where application_id = $1 and is_mock and dedupe_key = any($2::text[]) returning 1", [id, keys]);
    if (isLive.google() && isLive.slack() && (await drop([`slack-invite:${id}`])).length)
      await t.query("update onboarding set invite_sent_at = null where application_id = $1", [id]);
    if (isLive.slack()) {
      const simulated = await t.query(
        `update onboarding set slack_user_id = null, joined_at = null, welcome_sent_at = null, hr_notified_at = null, team_channel_id = null, team_added_at = null
         where application_id = $1 and slack_user_id like 'mock-%' returning 1`, [id]);
      if (simulated.length) await drop([`slack-welcome:${id}`, `slack-joined:${id}`, `slack-onboarded:${id}`, `hr-onboarded:${id}`]);
    }
  });
}

/**
 * Runs every step that is due for one person. The signature, the Slack join, a recorded check and
 * the timed job all call it. Running it twice, or twice at once, sends nothing twice.
 */
export async function advance(id: string): Promise<boolean> {
  const db = await getDb();
  const problems: string[] = [];
  const attempt = async (what: string, work: () => Promise<unknown>) => {
    try { await work(); } catch (error) {
      console.error(`Onboarding step failed for ${id}: ${what}:`, reasonOf(error));
      problems.push(`${what}: ${reasonOf(error)}.`);
    }
  };
  const finish = async () => {
    await db.query("update onboarding set problem = $2 where application_id = $1 and problem is distinct from $2", [id, problems.join("\n") || null]);
    return problems.length === 0;
  };
  /** Finds the person even if Slack's own message about the join never reached us. */
  const lookInSlack = (h: NewHire) => attempt("Could not check Slack for the new hire", async () => {
    const account = await findSlackAccount(h.row!.invited_email!);
    if (!account) return;
    const key = `slack-existing:${id}:${account.id}`;
    const [{ ours, reported }] = await db.query<{ ours: boolean; reported: boolean }>(
      `select exists (select 1 from onboarding where slack_user_id = $1) as ours, exists (select 1 from messages where dedupe_key = $2) as reported`, [account.id, key]);
    // An account from before the signature is no answer to our invite. Once reported, a later change to it is no join either.
    // One that we already know from another application goes to join(), which decides whose it is.
    if (!ours && (reported || account.changedAt < h.row!.created_at)) {
      if (h.status !== "rejected") await tellHr(db, key,
        `${h.name} has not joined through the invite yet, but their address already had a Slack account before they signed. If it is theirs, link it on their profile under "Already in Slack". Until then, they get no welcome message.\n\n${profileLink(id)}`, id);
      return;
    }
    if ((await join(db, id, account.id)) === "taken") throw new Error(TAKEN);
  });
  const load = async () => {
    const h = await findHire(db, id);
    return h && ["offer_signed", "onboarded"].includes(h.status) ? h : null;
  };

  let h = await findHire(db, id);
  if (h?.status === "rejected" && h.row) {
    // Withdrawn after signing. The account stays until an admin removes it, so HR has to hear about it.
    // Unless they signed for another job: then that application gets the account, and they stay.
    const [other] = await db.query<{ id: string; joined: boolean }>(
      `select a.id, b.joined_at is not null as joined from applications a join offers o on o.application_id = a.id and o.status = 'signed'
       left join onboarding b on b.application_id = a.id
       where a.id <> $1 and a.status in ('offer_signed', 'onboarded') and a.candidate_id = (select candidate_id from applications where id = $1)
       order by joined, o.signed_at limit 1`, [id]);
    if (other && !other.joined) {
      if (h.row.slack_user_id) {
        await db.query("insert into onboarding (application_id, page_token) values ($1, $2) on conflict (application_id) do nothing", [other.id, newToken()]);
        await join(db, other.id, h.row.slack_user_id);
        await advance(other.id);
      }
      return finish();
    }
    if (!other && !h.row.joined_at && h.row.invited_email && isLive.slack()) await lookInSlack(h);
    h = (await findHire(db, id))!;
    if (h.status === "rejected" && h.row?.joined_at && h.row.slack_user_id) await attempt("HR was not told about their Slack account", () =>
      other ? tellHr(db, `slack-remove:${id}`, `The offer to ${h!.name} was withdrawn, but they stay for another job and use a different Slack account there. Compare both profiles before you remove the old account.\n\n${profileLink(id)}\n${profileLink(other.id)}`, id) : tellHr(db, `slack-remove:${id}`, `The offer to ${h!.name} was withdrawn, but they are in Slack. Remove them in Slack's member settings.\n\n${profileLink(id)}`, id));
    return finish();
  }

  h = await load();
  if (!h) return true;
  if (!h.row) await db.query("insert into onboarding (application_id, page_token) values ($1, $2) on conflict (application_id) do nothing", [id, newToken()]);
  else if (!h.row.page_token) await db.query("update onboarding set page_token = $2 where application_id = $1 and page_token is null", [id, newToken()]);
  // An Onboarded person keeps that status, because the checks were real. They still need a real invite.
  await forgetMocks(db, id);
  h = await load();
  if (!h) return true;

  if (!h.row!.invite_sent_at && !h.row!.joined_at) await attempt("The Slack invite was not sent", async () => {
    const to = deliverTo(h!.email).toLowerCase();
    await db.query("update onboarding set invited_email = $2 where application_id = $1", [id, to]);
    const key = `slack-invite:${id}`;
    if (await delivered(db, key, sendEmail({ ...inviteEmail(h!, to, pageLink(h!.row!.page_token)), to, dedupeKey: key, applicationId: id })))
      await db.query("update onboarding set invite_sent_at = now() where application_id = $1 and invite_sent_at is null", [id]);
  });

  h = await load();
  if (h?.row && !h.row.joined_at && h.row.invited_email && isLive.slack()) await lookInSlack(h);

  h = await load();
  if (h?.row?.joined_at) {
    // They took over the account of a withdrawn application, after HR was already told to remove it.
    const [told] = await db.query(
      `select 1 from applications a join onboarding b on b.application_id = a.id and b.slack_user_id is null and b.joined_at is not null
       join messages m on m.dedupe_key = 'slack-remove:' || a.id and m.status in ('sent', 'sending')
       where a.id <> $1 and a.status = 'rejected' and a.candidate_id = (select candidate_id from applications where id = $1)`, [id]);
    if (told) await attempt("HR was not told to keep the Slack account", () => tellHr(db, `slack-keep:${id}`,
      `Do not remove ${h!.name} from Slack. The earlier reminder no longer applies, because they signed for another job: ${h!.hire.title}.\n\n${profileLink(id)}`, id));
    await Promise.all([
      attempt("The welcome message was not sent", () => welcome(db, h!)),
      attempt("HR was not told about the join", () => announceJoin(db, h!)),
    ]);
    if (h.status === "offer_signed" && h.cleared === ONBOARDING_CHECKS.length)
      await attempt("The status was not changed", () => transition(db, {
        applicationId: id, to: "onboarded", actor: { type: "system", name: "Onboarding" }, reason: "Joined Slack, and every check has cleared.",
      }));
  }

  h = await load();
  if (h?.status === "onboarded" && h.row?.joined_at) await attempt("Team access is not finished", () => openTeam(db, h!));

  return finish();
}

async function welcome(db: Db, h: NewHire) {
  const row = h.row!;
  if (row.welcome_sent_at) return;
  if (!row.welcome_message) {
    const { text } = await writeWelcome({ name: h.name, hire: h.hire, responsibilities: h.responsibilities, managerNote: row.manager_note });
    // The first writer wins, so a second run sends the same words.
    await db.query("update onboarding set welcome_message = $2 where application_id = $1 and welcome_message is null", [h.id, text]);
  }
  const [{ welcome_message }] = await db.query<{ welcome_message: string }>("select welcome_message from onboarding where application_id = $1", [h.id]);
  const key = `slack-welcome:${h.id}`;
  const text = [
    welcome_message,
    `Your onboarding page has your first day, paperwork and benefits:\n${pageLink(row.page_token)}`,
    `${h.status === "onboarded" ? "" : "Your team's channels open when your onboarding checks are complete. "}Please don't send ID documents or bank details here.`,
  ].join("\n\n");
  if (await delivered(db, key, sendSlack({ to: row.slack_user_id!, text, dedupeKey: key, applicationId: h.id })))
    await db.query("update onboarding set welcome_sent_at = now() where application_id = $1 and welcome_sent_at is null", [h.id]);
}

async function announceJoin(db: Db, h: NewHire) {
  if (h.row!.hr_notified_at) return;
  const open = CHECKS.filter(({ id }) => h.checks[id].result !== "cleared").map(({ label }) => `• ${label}`);
  const text = [
    `${h.name} joined Slack. Role: ${h.hire.title}. Start date: ${longDate(h.hire.startDate)}.`,
    open.length ? `Not onboarded yet. Still open:\n${open.join("\n")}` : "Every check has cleared.",
    profileLink(h.id),
  ].join("\n\n");
  if (await tellHr(db, `slack-joined:${h.id}`, text, h.id))
    await db.query("update onboarding set hr_notified_at = now() where application_id = $1 and hr_notified_at is null", [h.id]);
}

/** Runs only for the status "onboarded", which needs every check. This is where internal access opens. */
async function openTeam(db: Db, h: NewHire) {
  const row = h.row!;
  const name = teamChannel(h.hire.team);
  if (!row.team_added_at) {
    const channel = row.team_channel_id ?? await privateChannel(name);
    await db.query("update onboarding set team_channel_id = $2 where application_id = $1", [h.id, channel]);
    await addToChannel(channel, row.slack_user_id!);
    const manager = await findSlackUser(h.hire.managerEmail);
    if (manager) await addToChannel(channel, manager);
    if (!row.first_tasks) {
      const tasks = await writeFirstTasks(h.hire.title, h.responsibilities);
      if (tasks) await db.query("update onboarding set first_tasks = $2 where application_id = $1 and first_tasks is null", [h.id, JSON.stringify({ tasks } satisfies FirstTasks)]);
    }
    await db.query("update onboarding set team_added_at = now() where application_id = $1 and team_added_at is null", [h.id]);
  }
  const key = `slack-onboarded:${h.id}`;
  // The welcome comes first. The timed job repeats this until both messages are out.
  const [{ welcomed }] = await db.query<{ welcomed: boolean }>("select welcome_sent_at is not null as welcomed from onboarding where application_id = $1", [h.id]);
  await Promise.all([
    welcomed && delivered(db, key, sendSlack({
      to: row.slack_user_id!, dedupeKey: key, applicationId: h.id,
      text: `Your onboarding checks are complete, so your team's channel is open: ${name}. Your first-week tasks are on your onboarding page:\n${pageLink(row.page_token)}`,
    })),
    tellHr(db, `hr-onboarded:${h.id}`, `${h.name} is onboarded. Every check has cleared, and they are now in ${name}.\n\n${profileLink(h.id)}`, h.id),
  ]);
}

const TAKEN = "this Slack account already belongs to another active application. Check both profiles";

/**
 * Marks someone as joined. Takes the same lock as a withdrawal, so one of the two always sees the other.
 * "taken": the account belongs to another application. An earlier, withdrawn one of the same person gives it up.
 */
async function join(db: Db, id: string, slackUserId: string): Promise<"joined" | "already" | "taken"> {
  return db.tx(async (t) => {
    const [mine] = await t.query<{ candidate_id: string }>("select candidate_id from applications where id = $1 for update", [id]);
    const [row] = await t.query<{ joined_at: Date | null }>("select joined_at from onboarding where application_id = $1 for update", [id]);
    if (!mine || !row || row.joined_at) return "already";
    const [other] = await t.query<{ application_id: string; candidate_id: string; status: string }>(
      "select o.application_id, a.candidate_id, a.status from onboarding o join applications a on a.id = o.application_id where o.slack_user_id = $1", [slackUserId]);
    if (other) {
      if (other.status !== "rejected" || other.candidate_id !== mine.candidate_id) return "taken";
      await t.query("update onboarding set slack_user_id = null where application_id = $1", [other.application_id]);
    }
    await t.query("update onboarding set slack_user_id = $2, joined_at = now() where application_id = $1", [id, slackUserId]);
    return "joined";
  });
}

export interface SlackPerson { user: string; email: string; name: string }

/** Someone joined the workspace. Returns the application to continue with, if it is one of our hires, withdrawn or not. */
export async function handleJoin(db: Db, person: SlackPerson): Promise<string | null> {
  const email = person.email.trim().toLowerCase();
  const [known] = await db.query<{ application_id: string }>("select application_id from onboarding where slack_user_id = $1", [person.user]);
  const [match] = email ? await db.query<{ id: string }>(
    `select a.id from onboarding o join applications a on a.id = o.application_id
     where lower(o.invited_email) = $1 and o.joined_at is null and a.status in ('offer_signed', 'onboarded', 'rejected')
     order by a.status <> 'rejected' desc, o.created_at desc limit 1`, [email]) : [];
  if (match) {
    // An account that belongs to someone else is reported by advance().
    await join(db, match.id, person.user);
    return match.id;
  }
  // Slack sent the same person again under another event.
  if (known) return known.application_id;
  const waiting = await db.query<{ id: string; full_name: string }>(
    `select a.id, c.full_name from onboarding o join applications a on a.id = o.application_id join candidates c on c.id = a.candidate_id
     where a.status in ('offer_signed', 'onboarded') and o.joined_at is null and o.invite_sent_at is not null order by o.created_at`);
  // Nobody is expected, so this is a colleague.
  if (!waiting.length) return null;
  const same = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  const likely = waiting.filter((w) => person.name && same(w.full_name) === same(person.name));
  const list = (likely.length ? likely : waiting).slice(0, 5).map((w) => `• ${w.full_name}: ${profileLink(w.id)}`).join("\n");
  await tellHr(db, `slack-unmatched:${person.user}`, [
    `${person.name || "Someone"} (${email || "no email shown"}) joined Slack, but the address matches no new hire.`,
    likely.length === 1 ? "This is probably the same person, because the name is the same:" : "If this is a new hire, link them on their profile. We are waiting for:",
    list,
  ].join("\n\n"));
  return null;
}

/** Slack leaves out the email in some cases. */
export async function slackPerson(user: { id: string; real_name?: string; profile?: { email?: string; real_name?: string } }): Promise<SlackPerson> {
  const name = user.profile?.real_name || user.real_name || "";
  if (user.profile?.email || !isLive.slack()) return { user: user.id, email: user.profile?.email ?? "", name };
  const found = await slackApi<{ user: { profile?: { email?: string } } }>("users.info", { user: user.id });
  return { user: user.id, email: found.user.profile?.email ?? "", name };
}

/** HR says which Slack account belongs to this hire. Who said so is kept in the message to HR. */
export async function linkAccount(db: Db, id: string, email: string, by: string) {
  const user = await findSlackUser(email);
  if (!user) throw new OnboardingError("Nobody in the Slack workspace uses that address.");
  const h = await findHire(db, id);
  if (!h || !["offer_signed", "onboarded"].includes(h.status) || !h.row || h.row.joined_at) throw new OnboardingError("This changed in the meantime. Refresh the page.");
  const result = await join(db, id, user);
  if (result === "taken") throw new OnboardingError("That Slack account already belongs to another active application.");
  if (result === "already") throw new OnboardingError("This changed in the meantime. Refresh the page.");
  await tellHr(db, `slack-linked:${id}:${user}`, `${by} linked ${h.name} to a Slack account by hand.`, id);
}

export async function recordCheck(db: Db, id: string, input: { check: OnboardingCheck; result: Result; note: string; by: string }) {
  await db.tx(async (t) => {
    // The same lock as transition(), so a result cannot change while someone is being onboarded.
    const [row] = await t.query<{ status: string }>("select status from applications where id = $1 for update", [id]);
    if (row?.status !== "offer_signed") throw new OnboardingError("Checks can be changed only between signing and onboarding. Refresh the page.");
    await t.query("insert into onboarding_check_results (application_id, check_id, result, note, recorded_by) values ($1, $2, $3, $4, $5)",
      [id, input.check, input.result, input.note || null, input.by]);
  });
}

/** Always a person's decision. No email is sent: HR talks to the hire. If they are in Slack, advance() reminds HR to remove them. */
export async function withdrawHire(db: Db, id: string, by: string, reason: string) {
  await db.tx(async (t) => {
    const [row] = await t.query<{ status: string }>("select status from applications where id = $1 for update", [id]);
    if (row?.status !== "offer_signed") throw new OnboardingError("This changed in the meantime. Refresh the page.");
    await transition(t, { applicationId: id, to: "rejected", actor: { type: "human", name: by }, reason: `Withdrawn after signing: ${reason}` });
  });
}

/** A person replaces the suggested tasks. Claude's own version is kept. */
export async function saveTasks(db: Db, id: string, tasks: string[], by: string) {
  await db.tx(async (t) => {
    const [row] = await t.query<{ first_tasks: FirstTasks | null }>("select first_tasks from onboarding where application_id = $1 for update", [id]);
    if (!row) throw new OnboardingError("This changed in the meantime. Refresh the page.");
    const before = asTasks(row.first_tasks);
    const next: FirstTasks = {
      tasks: tasks.map((task) => ({ task, source: before?.tasks.find((old) => old.task === task)?.source ?? null })),
      edited_by: by, edited_at: new Date().toISOString(), suggested: before?.suggested ?? before?.tasks ?? [],
    };
    await t.query("update onboarding set first_tasks = $2 where application_id = $1", [id, JSON.stringify(next)]);
  });
}

/** Lets a message that was interrupted while sending go out again. */
export async function releaseStuck(db: Db, id: string) {
  await db.query(
    `update messages set status = 'failed', error = 'Interrupted while sending' where application_id = $1 and status = 'sending'
     and attempted_at < now() - interval '${STUCK}' and (dedupe_key like 'slack-%' or dedupe_key like 'hr-onboarded:%')`, [id]);
}

/** Supabase Cron calls this every minute. It also invites people if the call right after signing failed. */
export async function runOnboardingJobs(): Promise<{ checked: number; failed: number }> {
  const db = await getDb();
  const rows = await db.query<{ id: string }>(
    `select a.id from applications a join offers o on o.application_id = a.id and o.status = 'signed'
     left join onboarding b on b.application_id = a.id
     where a.status = 'offer_signed'
        or (a.status = 'onboarded' and b.page_token is not null and (
              b.problem is not null or (b.slack_user_id like 'mock-%' and $1) or b.team_added_at is null or b.welcome_sent_at is null or b.hr_notified_at is null or 2 > (
                select count(*) from messages m where m.status = 'sent'
                and m.dedupe_key in ('slack-onboarded:' || a.id, 'hr-onboarded:' || a.id))))
        or (a.status = 'rejected' and b.slack_user_id is not null and not exists (
              select 1 from messages m where m.status = 'sent' and m.dedupe_key = 'slack-remove:' || a.id))
        or (a.status = 'rejected' and b.joined_at is null and b.invite_sent_at > now() - interval '${WATCH_WITHDRAWN}')
     order by o.signed_at`, [isLive.slack()]);
  let failed = 0;
  // One failure must not stop the rest.
  for (const { id } of rows) if (!(await advance(id).catch((error) => { console.error(`Onboarding failed for ${id}:`, reasonOf(error)); return false; }))) failed++;
  return { checked: rows.length, failed };
}
