import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import { utc } from "@/features/offer/config";
import { isLive } from "@/lib/config";
import { getDb } from "@/lib/db";
import { ONBOARDING_CHECKS } from "@/lib/status";
import { manageOnboarding } from "./actions";
import { CHECKS, teamChannel } from "./content";
import { OnboardingForm } from "./form";
import { findHire, unmatchedJoins, type Result } from "./store";
import { plainWelcome } from "./welcome";
import s from "@/features/offer/offer.module.css";
import o from "./onboarding.module.css";

const ICON = { open: "hourglass", cleared: "check", failed: "x" } as const;
const WORD: Record<Result, string> = { open: "Open", cleared: "Cleared", failed: "Failed" };

const YourName = () => <label>Your name<input name="by" required minLength={2} maxLength={200} autoComplete="name"/></label>;

/** Shown in the Onboarding stage of the candidate. Null before an offer is signed. */
export async function onboardingDetails(applicationId: string) {
  const db = await getDb();
  const h = await findHire(db, applicationId);
  if (!h) return null;
  const { row, checks, cleared } = h;
  const active = h.status === "offer_signed";
  if (!active && h.status !== "onboarded" && !row) return null;
  const action = manageOnboarding.bind(null, applicationId);
  const total = ONBOARDING_CHECKS.length;
  const failed = CHECKS.filter(({ id }) => checks[id].result === "failed");
  const joining = row && !row.joined_at && (active || h.status === "onboarded");
  const joins = joining ? await unmatchedJoins(db) : [];
  const plain = row?.welcome_message && row.welcome_message === plainWelcome({ name: h.name, hire: h.hire, responsibilities: [], managerNote: row.manager_note });
  const tasks = row?.first_tasks;
  const steps = [
    { icon: "mail", label: "Invited", at: row?.invite_sent_at },
    { icon: "chat", label: "Joined Slack", at: row?.joined_at },
    { icon: "check", label: `${cleared} of ${total} checks`, done: cleared === total },
    { icon: "users", label: "Team access", at: row?.team_added_at },
  ] as const;

  return <div id="onboarding" className={s.panel}>
    <ul className={o.steps}>
      {steps.map((step) => {
        const at = "at" in step ? step.at : null;
        const done = "done" in step ? step.done : Boolean(at);
        return <li key={step.icon} data-done={done} title={at ? utc(at) : done ? "Done" : "Not yet"}>
          <Icon name={step.icon} size={16}/>{step.label}<span className="sr-only">{done ? ": done" : ": not yet"}</span>
        </li>;
      })}
      {!isLive.slack() && <li><MockLabel/></li>}
    </ul>

    <div className={s.stack}>
      {row?.problem && <div className={s.warning} role="status"><p style={{ whiteSpace: "pre-wrap" }}>{row.problem}</p></div>}
      {(row?.problem || (!row && active)) &&
        <OnboardingForm action={action} intent="retry" label={row ? "Try again" : "Send the Slack invite"} busy="Working…"/>}

      {active && <OnboardingForm action={action}>
        <YourName/>
        <ul className={o.checks}>
          {CHECKS.map(({ id, label, why }) => {
            const now = checks[id];
            return <li key={id}>
              <span className={o.state} data-result={now.result} role="img" aria-label={WORD[now.result]} title={WORD[now.result]}><Icon name={ICON[now.result]} size={16}/></span>
              <div>
                <strong>{label}</strong>
                <p className={s.muted}>{now.by && now.at ? `${now.by} · ${utc(now.at)}${now.note ? ` · ${now.note}` : ""}` : why}</p>
              </div>
              <div className={o.set}>
                {(["cleared", "failed", "open"] as const).filter((to) => to !== now.result && (to !== "open" || now.by)).map((to) =>
                  <button key={to} type="submit" name="set" value={`${id}:${to}`} title={to === "open" ? "Open again" : WORD[to]}
                    aria-label={`${label}: ${to === "open" ? "open again" : WORD[to].toLowerCase()}`}><Icon name={ICON[to]} size={16}/></button>)}
              </div>
            </li>;
          })}
        </ul>
        <label>Note for the result <span>(optional, no documents or medical details)</span><input name="note" maxLength={500}/></label>
      </OnboardingForm>}
      {active && failed.length > 0 && <p className={s.warning}>
        {failed.map((c) => c.label).join(", ")} did not clear. Nothing happens by itself. Talk to {h.name}, then open the check again or withdraw below. In the US, a background report has its own notice rules before you withdraw.
      </p>}
      {active && cleared === total && !row?.joined_at && <p className={s.muted}>Every check has cleared. {h.name} becomes Onboarded after joining Slack.</p>}
      {h.status === "onboarded" && (row?.team_added_at ? <p className={s.success}>Onboarded. Team channel: {teamChannel(h.hire.team)}</p>
        : <p className={s.muted}>Every check has cleared. {joining ? `Team access opens after ${h.name} joins Slack.` : "Team access is not open yet."}</p>)}
      {h.status === "rejected" && row?.joined_at && row.slack_user_id && <p className={s.warning}>This offer was withdrawn after {h.name} joined Slack. Unless they have another job here, an admin has to remove them in Slack’s member settings.</p>}

      {row?.invited_email && row.page_token && <p className={s.muted}><a href={`/onboarding/${row.page_token}`} target="_blank" rel="noreferrer">See their onboarding page</a></p>}

      {joining && <>
        {!isLive.slack() && row.invite_sent_at && <OnboardingForm action={action} intent="simulate" label="Simulate the Slack join" busy="Joining…"/>}
        {isLive.slack() && <details className={s.details}><summary>Already in Slack, or joined with a different address?</summary>
          <OnboardingForm action={action} intent="link" label="Link this account" busy="Linking…">
            {/* Chosen by name, because pages never show an email address. */}
            {joins.length > 0 ? <label>Their Slack account<select name="email" required defaultValue=""><option value="" disabled>Choose</option>
              {joins.map((j) => <option key={j.email} value={j.email}>{j.name}</option>)}</select></label>
              : <label>Their email in Slack<input name="email" type="email" required/></label>}
            <YourName/>
          </OnboardingForm>
          {joins.length > 0 && <details className={s.details}><summary>Not in the list?</summary>
            <OnboardingForm action={action} intent="link" label="Link this account" busy="Linking…">
              <label>Their email in Slack<input name="email" type="email" required/></label>
              <YourName/>
            </OnboardingForm>
          </details>}
        </details>}
        <details className={s.details}><summary>Greeting from {h.hire.managerName}</summary>
          <OnboardingForm action={action} intent="greeting" label="Save the greeting">
            <label>Added word for word to the welcome message <span>(empty: Claude passes on a short greeting)</span>
              <textarea name="note" rows={3} maxLength={500} defaultValue={row.manager_note ?? ""}/></label>
          </OnboardingForm>
        </details>
      </>}

      {row?.welcome_message && <details className={s.details}>
        <summary>Welcome message · {plain ? "standard text" : "written by Claude"}</summary>
        {plain && isLive.ai() && <p className={s.muted}>Claude’s version did not pass the checks, so the standard text was used.</p>}
        <p className={o.message}>{row.welcome_message}</p>
      </details>}

      {h.status === "onboarded" && row && <details className={s.details}>
        <summary>First-week tasks · {tasks?.edited_by ? `changed by ${tasks.edited_by}` : tasks ? "suggested by Claude" : "none yet"}</summary>
        <div className={s.stack}>
          {tasks?.tasks.some((t) => t.source) && <ul className={o.sources}>{tasks.tasks.map(({ task, source }, i) =>
            <li key={i}>{task}{source && <p className={s.muted}>From the job post: {source}</p>}</li>)}</ul>}
          <OnboardingForm action={action} intent="tasks" label="Save the tasks">
            <label>Tasks <span>(one per line, as agreed with {h.hire.managerName})</span>
              <textarea name="tasks" required rows={5} maxLength={2000} defaultValue={tasks?.tasks.map((t) => t.task).join("\n")}/></label>
            <YourName/>
          </OnboardingForm>
        </div>
      </details>}

      {active && <details className={s.details}><summary>Withdraw after signing</summary>
        <OnboardingForm action={action} intent="withdraw" label="Withdraw this hire" busy="Withdrawing…" danger>
          <p>This moves {h.name} to Rejected. The signed letter stays on record. No email is sent, so contact them yourself, and check the legal steps first.
            {row?.joined_at && " An admin also has to remove them in Slack."}</p>
          <YourName/>
          <label>Reason<textarea name="reason" required maxLength={2000}/></label>
        </OnboardingForm>
      </details>}
    </div>
  </div>;
}
