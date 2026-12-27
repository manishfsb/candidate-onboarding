import type { Metadata } from "next";
import { Icon } from "@/features/dashboard/icons";
import { CHECKS, onboardingPage } from "@/features/onboarding/content";
import { hireByToken } from "@/features/onboarding/store";
import { getDb } from "@/lib/db";
import s from "@/features/offer/offer.module.css";
import o from "@/features/onboarding/onboarding.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your onboarding · Niural", robots: { index: false, follow: false }, referrer: "no-referrer",
};

export default async function OnboardingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await hireByToken(await getDb(), token);
  if (!h) return <div className={s.portal}>
    <div className={s.card}>
      <h1>Page unavailable</h1>
      <p>Use the link in your Slack message. If it still doesn’t open, ask HR for help.</p>
    </div>
  </div>;
  const onboarded = h.status === "onboarded";
  // The status changes before Slack has added them, and Slack can refuse.
  const open = onboarded && Boolean(h.row?.team_added_at);
  const sections = onboardingPage(h.hire).filter((section) => open || section.stage === "joined");
  const tasks = h.row?.first_tasks?.tasks ?? [];

  return <div className={`${s.portal} ${o.page}`}>
    <div>
      <p className={s.kicker}>Niural · {h.hire.title}</p>
      <h1>Welcome, {h.name.trim().split(/\s+/, 1)[0]}</h1>
    </div>
    {onboarded ? <p className={s.success} role="status">Your checks are complete{open ? ", and your team’s channel is open." : ". Your team’s channel opens soon, and you will get a Slack message."}</p> :
      <section className={s.card}>
        <h2>Your checks</h2>
        {/* A failed check looks open here. HR talks to the person first. */}
        <ul className={o.progress}>
          {CHECKS.map(({ id, label }) => {
            const done = h.checks[id].result === "cleared";
            return <li key={id}><span className={o.state} data-result={done ? "cleared" : "open"} role="img" aria-label={done ? "Done" : "In progress"}>
              <Icon name={done ? "check" : "hourglass"} size={16}/></span>{label}</li>;
          })}
        </ul>
      </section>}
    {sections.map((section) => <section key={section.id} className={s.card}>
      <h2>{section.title}</h2>
      {section.text && <p>{section.text}</p>}
      {Boolean(section.items?.length) && <ul>{section.items!.map((item) => <li key={item}>{item}</li>)}</ul>}
    </section>)}
    {open && <section className={s.card}>
      <h2>Your first week</h2>
      {tasks.length ? <>
        <p>{h.row?.first_tasks?.edited_by ? "Agreed with your team." : `Suggestions based on your role. ${h.hire.managerName} may change them.`}</p>
        <ul>{tasks.map(({ task }) => <li key={task}>{task}</li>)}</ul>
      </> : <p>{h.hire.managerName} will agree on your first tasks with you.</p>}
    </section>}
    <p className={s.muted}>This page is private, so please do not share the link. The policies, paperwork and team details are samples for this demo.</p>
  </div>;
}
