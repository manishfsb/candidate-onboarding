import type { ActorType, Status } from "@/lib/status";
import { boardStage, type ProfileStage, type Stage } from "./stages";

export interface HistoryEntry {
  from_status: Status | null;
  to_status: Status;
  actor_type: ActorType;
  actor_name: string;
  reason: string | null;
  created_at: Date;
}
export interface Round {
  round: number;
  status: string;
  created_at: Date;
}
export interface StageVisit {
  stage: ProfileStage;
  /** Only for interview stages. */
  round?: number;
  /** The interview is being arranged, and the candidate moves here once a time is booked. */
  upcoming?: true;
  /** Null when the start was never recorded. */
  start: Date | null;
  /** Full days in the stage. Null while it is unknown or the stage was passed at once. */
  days: number | null;
  by: { type: ActorType; name: string } | null;
  note: string | null;
}

/** The interview that is being arranged comes before the stage the candidate is in. */
export const currentIndex = (visits: StageVisit[]) => Math.max(0, visits.findIndex(({ upcoming }) => !upcoming));

interface Input {
  history: HistoryEntry[];
  rounds: Round[];
  submitted: Date;
  /** What the board shows now. The first item agrees with it, except during onboarding. */
  current: { status: Status; stage: Stage; days: number; clearedAt: Date | null };
  /** Whether anything was done to onboard this person. Someone who has just signed always gets the stage. */
  onboarding?: boolean;
}

const DAY = 86_400_000;
const isBucket = (status: Status) => status === "screened" || status === "shortlisted";

/**
 * Every stage the candidate has been in, newest first, with the names used on the board, plus Onboarding. A first
 * interview that is being arranged comes above them. The status history says only "In Interview", so the rounds come
 * from the interviews themselves.
 */
export function buildHiringTimeline({ history, rounds, submitted, current, onboarding }: Input): StageVisit[] {
  const steps: { status: Status; start: Date | null; by: StageVisit["by"]; note: string | null }[] =
    [...history].sort((a, b) => a.created_at.getTime() - b.created_at.getTime()).map(entry => ({
      status: entry.to_status,
      start: entry.created_at,
      // Applying is always done by the candidate, so saying it adds nothing.
      by: entry.to_status === "applied" ? null : { type: entry.actor_type, name: entry.actor_name },
      note: entry.to_status === "applied" ? null : entry.reason,
    }));
  if (steps[0]?.status !== "applied") steps.unshift({ status: "applied", start: submitted, by: null, note: null });
  if (steps.at(-1)!.status !== current.status) steps.push({ status: current.status, start: null, by: null, note: null });
  // Nobody is both Screened and Shortlisted. The latest score or the latest decision by a person counts, and the
  // older one is left out. It stays in the status history.
  const bucket = steps.findLast(({ status }) => isBucket(status))?.status;
  const moves = steps.filter(({ status }) => !isBucket(status) || status === bucket)
    // Leaving one out can bring two visits of the same stage together. They are shown as the later one.
    .filter(({ status }, i, kept) => !(isBucket(status) && kept[i + 1]?.status === status));

  const visits: Omit<StageVisit, "days">[] = [];
  const shown = new Set<number>();
  let lastInterviewsEnded = -Infinity;
  moves.forEach(({ status, start, by, note }, index) => {
    if (status !== "in_interview") return visits.push({ stage: boardStage(status, null), start, by, note });
    const isCurrent = index === moves.length - 1;
    const end = isCurrent ? Infinity : moves[index + 1].start?.getTime() ?? Infinity;
    // Rejecting someone cancels their interview, but that round was still reached.
    const reached = rounds.filter(({ status, created_at }) => created_at.getTime() < end
      && (status !== "cancelled" || (!isCurrent && created_at.getTime() > lastInterviewsEnded)));
    lastInterviewsEnded = end;
    const numbers = [...new Set(reached.map(({ round }) => round))].sort((a, b) => a - b);
    const fresh = numbers.filter(round => !shown.has(round));
    // After a withdrawn offer there is no new round, and the candidate is back in the last one.
    const listed = fresh.length ? fresh : numbers.slice(-1);
    (listed.length ? listed : [1]).forEach((round, i) => {
      shown.add(round);
      const created = Math.min(...reached.filter(r => r.round === round).map(r => r.created_at.getTime()));
      const roundStart = i === 0 || !start ? start : new Date(Math.max(created, start.getTime()));
      visits.push({ stage: boardStage(status, round), round, start: roundStart, by: i === 0 ? by : null, note: i === 0 ? note : null });
    });
    // The offer stage gets its date when the letter goes out.
    if (isCurrent && current.clearedAt)
      visits.push({ stage: "offer", start: null, by: null, note: "Strong yes in every interview round" });
  });
  visits.at(-1)!.stage = current.stage;
  // Onboarding starts with the signature. The status history has no step for it.
  const signed = visits.findLastIndex(({ stage }) => stage === "offer_signed");
  if (signed >= 0 && (onboarding || current.status === "offer_signed") && visits[signed + 1]?.stage !== "onboarded")
    visits.splice(signed + 1, 0, { stage: "onboarding", start: visits[signed].start, by: null, note: null });

  const past = visits.map((visit, index): StageVisit => {
    const unsent = current.status === "in_interview" ? current.clearedAt : null;
    const next = visits[index + 1]?.start ?? (index === visits.length - 2 ? unsent : null);
    if (index === visits.length - 1) return { ...visit, days: unsent ? null : current.days };
    const spent = visit.start && next ? next.getTime() - visit.start.getTime() : 0;
    return { ...visit, days: spent > 0 ? Math.floor(spent / DAY) : null };
  }).reverse();
  // Later rounds are the current stage as soon as they are being arranged. Before the first one, the candidate stays Shortlisted.
  const next = current.status === "shortlisted" && rounds.find(({ status }) => status.startsWith("awaiting"));
  return next ? [{ stage: boardStage("in_interview", next.round), round: next.round, upcoming: true, start: null, days: null, by: null, note: null }, ...past] : past;
}
