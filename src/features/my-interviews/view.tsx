import Link from "next/link";
import { MockLabel } from "@/components/panel";
import { Avatar, Icon } from "@/features/dashboard/icons";
import { InterviewTime, ViewerTimeZone } from "@/features/dashboard/local-time";
import { RefreshAt, RefreshOnReturn, RelativeTime } from "@/features/dashboard/relative-time";
import w from "@/features/dashboard/workspace.module.css";
import { ANSWERS, answerKey } from "@/features/interview/store";
import { Glyph, type GlyphName } from "@/features/interview/symbols";
import { signOut } from "@/features/signin/actions";
import type { Context, Finished, Meeting, PlanState, Task, TaskKind, Upcoming } from "./store";
import s from "./my-interviews.module.css";

type IconName = Parameters<typeof Icon>[0]["name"];

const TASKS: Record<TaskKind, { icon: IconName; label: string; page: "timePage" | "reviewPage" }> = {
  time: { icon: "calendarAsk", label: "Choose a time", page: "timePage" },
  invite: { icon: "mail", label: "Answer the invite", page: "timePage" },
  feedback: { icon: "pen", label: "Write feedback", page: "reviewPage" },
  wording: { icon: "chat", label: "Check the wording", page: "reviewPage" },
};

const PLANS: Record<PlanState, string | null> = {
  ready: null,
  drafting: "Claude is still drafting them.",
  failed: "Claude could not draft them yet. We will try again.",
  missing: "Claude could not draft them. Please use your own questions.",
  updating: "Something changed in an earlier interview. Claude is updating them.",
  outdated: "Claude could not update them. They miss the latest from the earlier interviews.",
};

/** The home page of someone who interviews: what waits for them, what is booked, and what is done. */
export function MyInterviews({ person, recruiter, tasks, upcoming, finished, now }: {
  person: { id: string; name: string }; recruiter: boolean; tasks: Task[]; upcoming: Upcoming[]; finished: Finished[]; now: Date;
}) {
  const firstEnd = upcoming.length ? new Date(Math.min(...upcoming.map((u) => u.ends_at.getTime()))) : null;
  return (
    <Shell>
      <RefreshOnReturn />
      {firstEnd && <RefreshAt at={firstEnd} />}
      <header className={s.top}>
        <Avatar id={person.id} />
        <h1>Hi, {person.name.split(" ")[0]}</h1>
        {recruiter && <Link href="/admin" className={w.outline}><Icon name="home" size={16} />Dashboard</Link>}
        <SignOut />
      </header>

      <Section title="Waiting for you" count={tasks.length} empty="Nothing is waiting for you.">
        {tasks.map((task) => {
          const { icon, label, page } = TASKS[task.kind];
          return (
            <li key={task.id + task.kind} className={s.row}>
              <Who meeting={task} />
              <span className={s.since} title="Waiting since"><Icon name="hourglass" size={14} /><RelativeTime at={task.since} now={now} as="ago" /></span>
              <a href={task[page]} className={w.blue}><Icon name={icon} size={16} />{label}</a>
            </li>
          );
        })}
      </Section>

      <Section title="Upcoming" count={upcoming.length} empty="No interviews are booked.">
        {upcoming.map((meeting, n) => (
          <li key={meeting.id}>
            <div className={s.row}>
              <Who meeting={meeting} />
              <span className={s.when}>
                <InterviewTime at={meeting.starts_at} now={now} past={false} />
                <small><RelativeTime at={meeting.starts_at} end={meeting.ends_at} now={now} as="until" /></small>
              </span>
              {meeting.recording === "refused" && <span className={s.warn}><Icon name="videoOff" size={16} />Do not record</span>}
              <a href={meeting.timePage} className={w.outline} title="Time of the interview" aria-label={`Time of the interview with ${meeting.candidate.name}`}><Icon name="calendar" size={16} /></a>
              <a href={meeting.reviewPage} className={w.outline}><Icon name="form" size={16} />Plan</a>
              {meeting.meet_link && <a href={meeting.meet_link} className={w.blue}><Icon name="video" size={16} />Join</a>}
            </div>
            {meeting.recording === "on" && <p className={s.tell}><Icon name="video" size={16} />Fireflies asks to join. Tell {meeting.candidate.name.split(" ")[0]} before you let it in, and keep it out if they would rather not be recorded.</p>}
            <details className={s.prepare} open={n === 0}>
              <summary><Icon name="spark" size={16} />Suggested questions {meeting.is_mock && <MockLabel />}<Icon name="down" size={14} /></summary>
              {PLANS[meeting.plan] && <p role="status" className={s.quiet}>{PLANS[meeting.plan]}</p>}
              {meeting.questions.length > 0 && <ol>{meeting.questions.map((q) => <li key={q.title}><strong>{q.title}</strong>{q.question && <p>{q.question}</p>}</li>)}</ol>}
              {meeting.earlier.map((past) => <Before key={past.name} past={past} />)}
            </details>
          </li>
        ))}
      </Section>

      <Section title="Finished" count={finished.length} empty="No finished interviews yet.">
        {finished.map((meeting) => (
          <li key={meeting.id} className={s.row}>
            <Who meeting={meeting} />
            {meeting.starts_at && <span className={s.when}><InterviewTime at={meeting.starts_at} now={now} past /></span>}
            {meeting.not_held ? <span className={s.warn}><Icon name="videoOff" size={16} />Did not take place</span> : meeting.answer && <Answer answer={meeting.answer} />}
            <a href={meeting.reviewPage} className={w.outline} title="Open this interview" aria-label={`Open the interview with ${meeting.candidate.name}`}><Icon name="right" size={16} /></a>
          </li>
        ))}
      </Section>
    </Shell>
  );
}

/** Their profile was removed after they signed in. */
export const NoProfile = () => (
  <Shell><header className={s.top}><h1>This profile is not there any more</h1><SignOut /></header></Shell>
);

const Shell = ({ children }: { children: React.ReactNode }) => (
  <ViewerTimeZone><div className={w.shell}><div className={w.content}><div className={`${w.page} ${s.page}`}>{children}</div></div></div></ViewerTimeZone>
);

const SignOut = () => <form action={signOut} className={s.out}><button className={w.outline}>Sign out</button></form>;

function Section({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <section className={s.section}>
      <h2>{title}{count > 0 && <span>{count}</span>}</h2>
      <div className={w.paper}>{count ? <ul>{children}</ul> : <p className={s.quiet}>{empty}</p>}</div>
    </section>
  );
}

const Who = ({ meeting }: { meeting: Meeting }) => (
  <div className={s.who}><Avatar id={meeting.candidate.id} /><div><strong>{meeting.candidate.name}</strong><small>{meeting.type} · {meeting.job}</small></div></div>
);

function Answer({ answer }: { answer: NonNullable<Finished["answer"]> }) {
  const key = answerKey(answer);
  return <span className={s.answer} title="Your answer"><Glyph name={key as GlyphName} size={16} />{ANSWERS[key].label}</span>;
}

function Before({ past }: { past: Context }) {
  return (
    <section className={s.before}>
      <h3><Icon name="chat" size={16} />{past.name} with {past.interviewer}</h3>
      {past.topics.length > 0 && <ul>{past.topics.map((t) => (
        <li key={t.topic}><Icon name="check" size={14} /><div>{t.topic}{t.answer && <q>{t.answer}</q>}</div></li>
      ))}</ul>}
      {past.open.length > 0 && <><h4>Still open</h4><ul>{past.open.map((text) => <li key={text}><Glyph name="ask" size={15} /><div>{text}</div></li>)}</ul></>}
    </section>
  );
}
