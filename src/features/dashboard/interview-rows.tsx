import type { Attendee, BoardInterview, Mark, Vote } from "./interviews";
import { Avatar, Icon } from "./icons";
import { InterviewTime } from "./local-time";
import s from "./interview-rows.module.css";

const markIcons = { yes: "check", no: "x", waiting: "clock" } as const satisfies Record<NonNullable<Mark>, string>;
const votes = {
  strong_yes: ["heart", "Strong yes"], yes: ["thumbUp", "Yes"], unsure: ["help", "Not sure"],
  no: ["thumbDown", "No"], strong_no: ["ban", "Strong no"],
} as const satisfies Record<Vote, readonly [string, string]>;

function Face({ id, name, mark, note }: { id: string; name: string } & Attendee) {
  const label = `${name}: ${note}`;
  return <span className={s.face} role="img" aria-label={label} title={label}>
    <Avatar id={id}/>
    {mark && <i data-mark={mark}><Icon name={markIcons[mark]} size={9}/></i>}
  </span>;
}

function VoteBadge({ vote }: { vote: Vote }) {
  const [icon, label] = votes[vote];
  return <span className={s.vote} data-vote={vote} title={label}><Icon name={icon} size={13}/><span>{label}</span></span>;
}

/** A picture or symbol that stands for words. The words are in its tooltip. */
function Sign({ name, label, ...rest }: { name: Parameters<typeof Icon>[0]["name"]; label: string; className?: string }) {
  return <span role="img" aria-label={label} title={label} {...rest}><Icon name={name} size={16}/></span>;
}

const signs = {
  unbooked: ["calendarAsk", "No interview time yet"], booked: ["calendar", "Interview booked"],
  held: ["video", "Interview"], not_held: ["videoOff", "The interview did not take place"],
} as const;

/** The newest round in full, and the vote from each earlier round below it. */
export function InterviewRows({ interviews, candidate }: { interviews: BoardInterview[]; candidate: { id: string; name: string } }) {
  const [now, ...earlier] = interviews;
  if (!now) return null;
  const interviewer = { id: now.interviewer_id, name: now.interviewer_name };
  const [icon, label] = signs[now.state];
  return <div className={s.rows}>
    <div className={s.row}>
      <Sign name={icon} label={label}/>
      {now.state !== "unbooked" && now.starts_at
        ? <InterviewTime at={now.starts_at} now={now.read_at} past={now.state !== "booked"}/>
        : now.state === "unbooked" && <span>No time yet</span>}
      <span className={s.faces}><Face {...candidate} {...now.candidate}/><Face {...interviewer} {...now.interviewer}/></span>
    </div>
    <div className={s.row}>
      <span className={s.small}><Avatar id={interviewer.id}/></span>
      <span className={s.name}>{interviewer.name}</span>
      {now.vote ? <VoteBadge vote={now.vote}/>
        : now.state === "held" && <Sign name="hourglass" label="Feedback not submitted yet" className={s.pending}/>}
    </div>
    {earlier.map((past) => <div key={past.id} className={s.row} data-earlier>
      <Sign name={signs[past.state][0]} label={`Interview round ${past.round}`}/>
      {past.starts_at && <InterviewTime at={past.starts_at} now={past.read_at} past/>}
      <span className={s.faces}>
        {/* A vote already shows that they were there. */}
        <Face id={past.interviewer_id} name={past.interviewer_name} {...past.interviewer} mark={past.vote ? null : past.interviewer.mark}/>
        {past.vote ? <VoteBadge vote={past.vote}/>
          : past.state === "held" && <Sign name="hourglass" label="Feedback not submitted yet" className={s.pending}/>}
      </span>
    </div>)}
  </div>;
}
