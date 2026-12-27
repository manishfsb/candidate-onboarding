import { boardStage, stages } from "@/features/dashboard/stages";
import type { Db } from "@/lib/db";
import { limits } from "./config";
import { loadFacts } from "./facts";
import { byImportance, findNeeds, type Kind, type Need } from "./rules";

export type { Need } from "./rules";

/** One line of the list: a candidate, and everything that waits for them. The first need is the most important. */
export interface Waiting {
  id: string;
  name: string;
  job: string;
  /** The column on the job board. */
  stage: string;
  stageSince: Date;
  needs: [Need, ...Need[]];
}

export const profileOf = ({ id, needs: [first] }: Waiting) => `/admin/candidates/${id}${first.section ? `#${first.section}` : ""}`;

/** Everyone who is held up, the most important first. Reads only, so any page or job can call it. */
export async function needsYou(db: Db, now = new Date()): Promise<Waiting[]> {
  const people = await loadFacts(db, now);
  return people.flatMap((p): Waiting[] => {
    const [first, ...rest] = findNeeds(p, now);
    const round = p.interviews.at(-1)?.round ?? null;
    return first ? [{ id: p.id, name: p.name, job: p.job, stage: stages[boardStage(p.status, round, p.cleared)], stageSince: p.stage_since, needs: [first, ...rest] }] : [];
  }).sort((a, b) => byImportance(a.needs[0], b.needs[0]));
}

/** One row on the page. `text` is set when it stands for several people with the same need. */
export interface ListRow { people: [Waiting, ...Waiting[]]; text?: string; suggestion?: string }

/** What a row says about several people at once. Only kinds that happen in bulk are folded. */
const FOLDED: Partial<Record<Kind, [text: string, suggestion: string]>> = {
  below_threshold: ["people have been in Screened for more than a day, and nobody has decided yet.", "Read the evidence, then shortlist or reject."],
  not_invited: ["people have no interview being arranged.", "Press “Send interview times” on each profile."],
  choose_time: ["people have not chosen an interview time.", "Reminders go out by themselves. Call the ones who already got one."],
  screening_failed: ["applications could not be screened.", "Try again on each profile."],
};

/** Folds long runs of the same need into one row. Someone with an urgent or a second need keeps their own. */
export function foldRows(list: Waiting[]): ListRow[] {
  const foldable = ({ needs: [first, second] }: Waiting) => !first.urgent && !second && FOLDED[first.kind] !== undefined;
  const same = (a: Waiting, b: Waiting) => a.needs[0].kind === b.needs[0].kind && a.needs[0].group === b.needs[0].group;
  const rows: ListRow[] = [];
  const seen = new Set<Waiting>();
  for (const person of list) {
    if (seen.has(person)) continue;
    const people = foldable(person) ? list.filter((p) => foldable(p) && same(p, person)) : [];
    if (people.length < limits.foldFrom) { rows.push({ people: [person] }); continue; }
    people.forEach((p) => seen.add(p));
    const [text, suggestion] = FOLDED[person.needs[0].kind]!;
    rows.push({ people: people as ListRow["people"], text: `${people.length} ${text}`, suggestion });
  }
  return rows;
}

/** "5 hours", "1 day", "3 days" */
export function ageOf(since: Date, now: Date): string {
  const hours = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 3_600_000));
  const [n, unit] = hours < 24 ? [hours, "hour"] : [Math.floor(hours / 24), "day"];
  return n ? `${n} ${unit}${n === 1 ? "" : "s"}` : "less than an hour";
}
