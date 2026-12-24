import { z } from "zod";
import { OfferTerms, ScreeningResult } from "../../contracts";
import { STATUSES, type Status } from "../../status";
import candidates from "./candidates.json";
import interviewers from "./interviewers.json";
import interviews from "./interviews.json";
import jobs from "./jobs.json";
import offers from "./offers.json";

/** Checks the demo data files, and the links between them, before anything is saved. */

export const SLOT_MINUTES = 45;

const id = z.number().int().positive();
const text = z.string().trim().min(1);
const email = z.email().refine((value) => value === value.toLowerCase(), "Use lowercase letters");
const webUrl = z.url({ protocol: /^https?$/ });

const Interviewer = z.strictObject({ id, name: text, email });

const Job = z.strictObject({
  id,
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens"),
  title: text,
  team: text,
  location: text,
  experience_level: text,
  status: z.enum(["open", "paused", "closed"]),
  shortlist_threshold: z.number().int().min(0).max(100),
  interviewer_id: id,
  summary: text,
  responsibilities: z.array(text).min(1),
  requirements: z.array(text).min(1),
});

const Candidate = z.strictObject({
  id,
  full_name: text,
  email,
  linkedin_url: webUrl.refine((value) => /^https:\/\/(www\.)?linkedin\.com\/in\/[^/]+\/?$/.test(value), "Use https://www.linkedin.com/in/name"),
  portfolio_url: webUrl.nullish(),
  applied_role: text,
  status: z.enum(STATUSES),
  applied_days_ago: z.number().min(0),
  years_experience: z.number().min(0),
  skills: z.array(text).min(1),
  employers: z.array(text).min(1),
  achievements: z.array(text).min(1),
  education: z.array(text),
  screening: z.strictObject({ score: ScreeningResult.shape.score.nullable(), gaps: z.array(text).min(1) }),
  /** Who made the offer or rejection, and why. */
  decision: z.strictObject({ interviewer_id: id, reason: text }).optional(),
  onboarding: z.strictObject({ slack_user_id: text, welcome_message: text }).optional(),
});

const Interview = z.strictObject({
  candidate_id: id,
  interviewer_id: id,
  status: z.enum(["awaiting_candidate", "confirmed", "completed"]),
  slots: z
    .array(z.strictObject({
      business_days_from_now: z.number().int(),
      utc_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, such as 14:30"),
    }))
    .min(1),
  feedback: z.strictObject({ recommendation: z.enum(["hire", "no_hire", "unsure"]), notes: text }).optional(),
});

const Offer = z.strictObject({
  candidate_id: id,
  manager_id: id,
  status: z.enum(["sent", "signed"]),
  base_salary: OfferTerms.shape.base_salary,
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter code, such as USD"),
  compensation_structure: OfferTerms.shape.compensation_structure,
  equity: text.optional(),
  starts_in_business_days: z.number().int().positive(),
});

const Fixtures = z.object({
  interviewers: z.array(Interviewer).min(1),
  jobs: z.array(Job).min(1),
  candidates: z.array(Candidate),
  interviews: z.array(Interview),
  offers: z.array(Offer),
});

export type Fixtures = z.infer<typeof Fixtures>;
export type Candidate = z.infer<typeof Candidate>;
export type Interview = z.infer<typeof Interview>;
export type Offer = z.infer<typeof Offer>;

export const rawFixtures = { interviewers, jobs, candidates, interviews, offers };

/** Statuses that need each kind of record. */
const INTERVIEWED: Status[] = ["in_interview", "offer", "offer_signed", "onboarded"];
const OFFERED: Status[] = ["offer", "offer_signed", "onboarded"];
const INTERVIEW_FITS: Record<Interview["status"], Status[]> = {
  awaiting_candidate: ["shortlisted"],
  confirmed: ["in_interview"],
  completed: INTERVIEWED,
};
const OFFER_FITS: Record<Offer["status"], Status[]> = { sent: ["offer"], signed: ["offer_signed", "onboarded"] };

function fail(problems: string[]): never {
  throw new Error(`The demo data in src/lib/db/fixtures has problems. Nothing was saved.\n${problems.map((p) => `- ${p}`).join("\n")}`);
}

/** Returns typed data, or throws one error that lists every problem found. */
export function parseFixtures(raw: unknown): Fixtures {
  const parsed = Fixtures.safeParse(raw);
  if (!parsed.success) {
    fail(parsed.error.issues.map(({ path: [file, index, ...field], message }) => {
      const record = (raw as Record<string, Record<string, unknown>[]>)?.[String(file)]?.[Number(index)];
      const name = record?.full_name ?? record?.title ?? record?.name;
      const where = [`${String(file)}.json`, index !== undefined && `record ${Number(index) + 1}${name ? ` (${name})` : ""}`, field.join(".")];
      return `${where.filter(Boolean).join(", ")}: ${message}`;
    }));
  }
  const data = parsed.data;
  const problems: string[] = [];

  const unique = <T>(file: string, field: string, rows: T[], value: (row: T) => unknown) => {
    const seen = new Set<unknown>();
    for (const row of rows) {
      const v = value(row);
      if (v === undefined) continue;
      if (seen.has(v)) problems.push(`${file}.json: ${field} ${v} is used more than once`);
      seen.add(v);
    }
  };
  unique("interviewers", "id", data.interviewers, (i) => i.id);
  unique("interviewers", "email", data.interviewers, (i) => i.email);
  unique("jobs", "id", data.jobs, (j) => j.id);
  unique("jobs", "slug", data.jobs, (j) => j.slug);
  unique("candidates", "id", data.candidates, (c) => c.id);
  unique("candidates", "email", data.candidates, (c) => c.email);
  unique("candidates", "onboarding.slack_user_id", data.candidates, (c) => c.onboarding?.slack_user_id);
  unique("interviews", "candidate_id", data.interviews, (i) => i.candidate_id);
  unique("offers", "candidate_id", data.offers, (o) => o.candidate_id);

  const needInterviewer = (where: string, field: string, value: number) => {
    if (!data.interviewers.some((i) => i.id === value)) problems.push(`${where}: ${field} ${value} is not in interviewers.json`);
  };
  for (const job of data.jobs) needInterviewer(`jobs.json, ${job.title}`, "interviewer_id", job.interviewer_id);

  for (const c of data.candidates) {
    const where = `candidates.json, ${c.full_name}`;
    const job = data.jobs.find((j) => j.slug === c.applied_role);
    const { score } = c.screening;
    if (!job) problems.push(`${where}: applied_role "${c.applied_role}" is not a slug in jobs.json`);
    if (c.status === "applied" && score !== null) problems.push(`${where}: screening.score must be null while the status is applied`);
    if (c.status !== "applied" && score === null) problems.push(`${where}: status ${c.status} needs a screening.score`);
    if (job && score !== null && !["screened", "rejected"].includes(c.status) && score < job.shortlist_threshold) {
      problems.push(`${where}: status ${c.status} needs a score of at least ${job.shortlist_threshold}, the threshold for ${job.title}`);
    }
    const decided = OFFERED.includes(c.status) || c.status === "rejected";
    if (decided !== Boolean(c.decision)) problems.push(`${where}: status ${c.status} ${decided ? "needs" : "cannot have"} a decision`);
    if (c.decision) needInterviewer(where, "decision.interviewer_id", c.decision.interviewer_id);
    const onboarded = c.status === "onboarded";
    if (onboarded !== Boolean(c.onboarding)) problems.push(`${where}: status ${c.status} ${onboarded ? "needs" : "cannot have"} onboarding details`);
    if (INTERVIEWED.includes(c.status) && !data.interviews.some((i) => i.candidate_id === c.id)) {
      problems.push(`${where}: status ${c.status} needs a record in interviews.json`);
    }
    if (OFFERED.includes(c.status) && !data.offers.some((o) => o.candidate_id === c.id)) {
      problems.push(`${where}: status ${c.status} needs a record in offers.json`);
    }
  }

  const candidateFor = (where: string, candidateId: number, recordStatus: string, fits: Status[]) => {
    const candidate = data.candidates.find((c) => c.id === candidateId);
    if (!candidate) problems.push(`${where}: candidate_id ${candidateId} is not in candidates.json`);
    else if (!fits.includes(candidate.status)) {
      problems.push(`${where}: status ${recordStatus} does not fit ${candidate.full_name}, whose status is ${candidate.status}`);
    }
  };

  const booked: { interviewer: number; day: number; minute: number; where: string }[] = [];
  data.interviews.forEach((interview, index) => {
    const where = `interviews.json, record ${index + 1}`;
    const { status, slots } = interview;
    candidateFor(where, interview.candidate_id, status, INTERVIEW_FITS[status]);
    needInterviewer(where, "interviewer_id", interview.interviewer_id);
    if (status !== "awaiting_candidate" && slots.length !== 1) problems.push(`${where}: status ${status} needs exactly one slot`);
    if ((status === "completed") !== Boolean(interview.feedback)) {
      problems.push(`${where}: status ${status} ${status === "completed" ? "needs" : "cannot have"} feedback`);
    }
    for (const slot of slots) {
      const day = slot.business_days_from_now;
      if (status === "completed" ? day >= 0 : day <= 0) {
        problems.push(`${where}: business_days_from_now must be ${status === "completed" ? "negative" : "positive"} when the status is ${status}`);
      }
      const [hours, minutes] = slot.utc_time.split(":").map(Number);
      const minute = hours * 60 + minutes;
      const clash = booked.find((b) =>
        b.interviewer === interview.interviewer_id && b.day === day && Math.abs(b.minute - minute) < SLOT_MINUTES);
      if (clash) problems.push(`${where}: the ${slot.utc_time} slot overlaps one in ${clash.where} for the same interviewer`);
      booked.push({ interviewer: interview.interviewer_id, day, minute, where });
    }
  });

  data.offers.forEach((offer, index) => {
    const where = `offers.json, record ${index + 1}`;
    candidateFor(where, offer.candidate_id, offer.status, OFFER_FITS[offer.status]);
    needInterviewer(where, "manager_id", offer.manager_id);
  });

  if (problems.length) fail(problems);
  return data;
}
