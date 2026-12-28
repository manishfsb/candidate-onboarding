import { mockNotes } from "@/lib/adapters/notetaker";
import type { OfferTerms, ResearchResult, ScreeningResult } from "@/lib/contracts";
import { newToken, sha256 } from "@/lib/crypto";
import type { Db } from "@/lib/db";
import interviewers from "@/lib/db/fixtures/interviewers.json";
import { seed } from "@/lib/db/seed";
import type { Status } from "@/lib/status";
import candidates from "../fixtures/candidates.json";
import interviews from "../fixtures/interviews.json";
import jobs from "../fixtures/jobs.json";
import offers from "../fixtures/offers.json";

/**
 * Made-up people and jobs for tests, with someone at every stage. The app never loads them.
 * Each record's short id becomes a fixed UUID, so tests can rely on it.
 */

interface Candidate {
  id: number;
  full_name: string;
  email: string;
  linkedin_url: string;
  portfolio_url: string | null;
  applied_role: string;
  status: Status;
  applied_days_ago: number;
  years_experience: number;
  skills: string[];
  employers: string[];
  achievements: string[];
  education: string[];
  screening: { score: number | null; gaps: string[] };
  decision?: { interviewer_id: number; reason: string };
  onboarding?: { slack_user_id: string; welcome_message: string };
}
interface Interview {
  candidate_id: number;
  interviewer_id: number;
  status: string;
  slots: { business_days_from_now: number; utc_time: string }[];
  feedback?: { recommendation: string; notes: string };
}
type Offer = (typeof offers)[number];

const people = candidates as Candidate[];
const SLOT_MINUTES = 45;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 86_400_000;

const candidateId = (n: number) => id(100 + n);
const applicationId = (n: number) => id(200 + n);
const interviewId = (n: number) => id(300 + n);
const offerId = (n: number) => id(400 + n);

const jobOf = (c: Candidate) => jobs.find((j) => j.slug === c.applied_role)!;
const interviewerOf = (n: number) => interviewers.find((i) => i.id === n)!;

/** Weekday at a given UTC hour, `n` business days from now (negative = past). */
function businessDay(n: number, hour: number, minute = 0): Date {
  const day = new Date();
  day.setUTCHours(hour, minute, 0, 0);
  for (let left = Math.abs(n); left > 0; ) {
    day.setUTCDate(day.getUTCDate() + Math.sign(n));
    if (![0, 6].includes(day.getUTCDay())) left--;
  }
  return day;
}

const HIRED: Status[] = ["applied", "screened", "shortlisted", "in_interview", "offer", "offer_signed", "onboarded"];
const pathTo = (status: Status): Status[] =>
  status === "rejected" ? ["applied", "screened", "rejected"] : HIRED.slice(0, HIRED.indexOf(status) + 1);

function historyActor(to: Status, c: Candidate): [type: string, name: string, reason: string] {
  const { score } = c.screening;
  switch (to) {
    case "applied": return ["candidate", c.full_name, "Application submitted"];
    case "screened": return ["ai", "Claude", `Scored ${score}`];
    case "shortlisted": return ["ai", "Claude", `Score ${score} meets the threshold of ${jobOf(c).shortlist_threshold}`];
    case "in_interview": return ["system", "Scheduler", "Interview time confirmed"];
    case "offer":
    case "withdrawn": return ["candidate", c.full_name, "Withdrew"];
    case "rejected": return ["human", interviewerOf(c.decision!.interviewer_id).name, c.decision!.reason];
    case "offer_signed": return ["candidate", c.full_name, "Offer signed"];
    case "onboarded": return ["system", "Slack", "Joined the workspace"];
  }
}

const slugOf = (c: Candidate) => c.full_name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** Adds the real roles, then the made-up jobs and people. Expects an empty database. */
export async function seedDemo(db: Db) {
  await seed(db);
  await db.tx(async (t) => {
    for (const j of jobs)
      await t.query(
        `insert into jobs (id, slug, title, team, location, experience_level, summary, responsibilities,
           requirements, status, shortlist_threshold, interviewer_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id(j.id), j.slug, j.title, j.team, j.location, j.experience_level, j.summary, j.responsibilities,
          j.requirements, j.status, j.shortlist_threshold, id(j.interviewer_id),
        ],
      );
    for (const c of people) await addCandidate(t, c);
    for (const i of interviews as Interview[]) await addInterview(t, i);
    for (const o of offers) await addOffer(t, o);
    for (const c of people) await addOnboarding(t, c);
  });
}

async function addCandidate(t: Db, c: Candidate) {
  const job = jobOf(c);
  const { score, gaps } = c.screening;
  const application = applicationId(c.id);
  const submitted = new Date(Date.now() - c.applied_days_ago * DAY - 3_600_000);
  await t.query("insert into candidates (id, full_name, email) values ($1, $2, $3)", [candidateId(c.id), c.full_name, c.email]);
  await t.query(
    `insert into applications (id, candidate_id, job_id, status, linkedin_url, portfolio_url, resume_path,
       resume_filename, resume_mime, screening_state, submitted_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'application/pdf', $9, $10, $10)`,
    [
      application, candidateId(c.id), id(job.id), c.status, c.linkedin_url, c.portfolio_url ?? null,
      `${application}/resume.pdf`, `${slugOf(c)}-resume.pdf`, score === null ? "pending" : "done", submitted,
    ],
  );

  const path = pathTo(c.status);
  for (const [i, to] of path.entries()) {
    const at = new Date(submitted.getTime() + ((Date.now() - submitted.getTime()) * i) / path.length);
    await t.query(
      `insert into status_history (application_id, from_status, to_status, actor_type, actor_name, reason, created_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [application, path[i - 1] ?? null, to, ...historyActor(to, c), at],
    );
  }
  if (score === null) return;

  const [achievement] = c.achievements;
  const screening: ScreeningResult = {
    skills: c.skills,
    years_experience: c.years_experience,
    education: c.education,
    employers: c.employers,
    achievements: c.achievements,
    score,
    strengths: [achievement, `Relevant skills: ${c.skills.slice(0, 2).join(", ")}`],
    gaps,
    rationale: `${c.full_name} has ${c.years_experience} years of experience. ${achievement}. Main gap: ${gaps[0]}.`,
  };
  await t.query(
    `insert into screenings (application_id, score, threshold, result, model, is_mock)
     values ($1, $2, $3, $4, 'mock', true)`,
    [application, score, job.shortlist_threshold, JSON.stringify(screening)],
  );
  if (score < job.shortlist_threshold) return;

  const research: ResearchResult = {
    profiles: (["linkedin", "x"] as const).map((platform) => ({
      platform, url: null, confidence: "no_match" as const, match_reason: "Fictional candidate", findings: [],
    })),
    discrepancies: [],
    brief: `${c.full_name} brings ${c.years_experience} years of experience, most recently at ${c.employers[0]}. Strongest result: ${achievement}. Ask about this gap: ${gaps[0]}.`,
  };
  await t.query("insert into research_profiles (application_id, result, model, is_mock) values ($1, $2, 'mock', true)", [
    application, JSON.stringify(research),
  ]);
}

async function addInterview(t: Db, interview: Interview) {
  const n = interview.candidate_id;
  const interviewer = interviewerOf(interview.interviewer_id);
  const confirmed = interview.status !== "awaiting_candidate";
  await t.query(
    `insert into interviews (id, application_id, interviewer_id, status, candidate_token, interviewer_token,
       offered_at, calendar_event_id, meet_link, candidate_rsvp)
     values ($1, $2, $3, $4, $5, $6, now(), $7, $8, $9)`,
    [
      interviewId(n), applicationId(n), id(interviewer.id), interview.status, newToken(), newToken(),
      confirmed ? `mock_interview_${n}` : null,
      confirmed ? `https://meet.example.com/demo-${n}` : null,
      confirmed ? "accepted" : "needs_action",
    ],
  );
  for (const slot of interview.slots) {
    const [hour, minute] = slot.utc_time.split(":").map(Number);
    const start = businessDay(slot.business_days_from_now, hour, minute);
    await t.query(
      `insert into interview_slots (interview_id, interviewer_id, starts_at, ends_at, status, hold_event_id)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        interviewId(n), id(interviewer.id), start, new Date(start.getTime() + SLOT_MINUTES * 60_000),
        confirmed ? "confirmed" : "held", confirmed ? null : `mock_hold_${start.getTime()}`,
      ],
    );
  }
  if (!interview.feedback) return;

  const transcript = mockNotes(`mock_meeting_${n}`);
  await t.query(
    `insert into transcripts (interview_id, external_id, source, content, summary, is_mock)
     values ($1, $2, 'fireflies', $3, $4, true)`,
    [interviewId(n), transcript.externalId, transcript.content, transcript.summary],
  );
  await t.query("insert into feedback (interview_id, author, recommendation, notes) values ($1, $2, $3, $4)", [
    interviewId(n), interviewer.name, interview.feedback.recommendation, interview.feedback.notes,
  ]);
}

async function addOffer(t: Db, offer: Offer) {
  const n = offer.candidate_id;
  const c = people.find((x) => x.id === n)!;
  const manager = interviewerOf(offer.manager_id);
  const signed = offer.status === "signed";
  const terms: OfferTerms = {
    job_title: jobOf(c).title,
    start_date: businessDay(offer.starts_in_business_days, 14).toISOString().slice(0, 10),
    base_salary: offer.base_salary,
    currency: offer.currency,
    compensation_structure: offer.compensation_structure,
    equity: offer.equity,
    manager_name: manager.name,
    manager_email: manager.email,
  };
  const salary = offer.base_salary.toLocaleString("en-US", { style: "currency", currency: offer.currency, maximumFractionDigits: 0 });
  const paid = offer.compensation_structure.charAt(0).toLowerCase() + offer.compensation_structure.slice(1);
  const letter = [
    `Dear ${c.full_name},`,
    `We are pleased to offer you the position of ${terms.job_title}, reporting to ${manager.name}. Your start date is ${terms.start_date}. Your base salary is ${salary} a year, ${paid}${offer.equity ? `, with ${offer.equity}` : ""}.`,
    "This letter is a demo and not a real offer.",
    `Sincerely,\n${manager.name}`,
  ].join("\n\n");
  await t.query(
    `insert into offers (id, application_id, status, terms, letter_text, letter_hash, sign_token, reviewed_by,
       reviewed_at, sent_at, signed_at, signature_name, signer_ip)
     values ($1, $2, $3, $4, $5, $6, $7, $8, now(), now(), $9, $10, $11)`,
    [
      offerId(n), applicationId(n), offer.status, JSON.stringify(terms), letter, sha256(letter),
      newToken(), manager.name, signed ? new Date() : null, signed ? c.full_name : null, signed ? "203.0.113.10" : null,
    ],
  );
}

async function addOnboarding(t: Db, c: Candidate) {
  if (!c.onboarding) return;
  await t.query(
    `insert into onboarding (application_id, invite_sent_at, slack_user_id, joined_at, welcome_message, welcome_sent_at, hr_notified_at)
     values ($1, now(), $2, now(), $3, now(), now())`,
    [applicationId(c.id), c.onboarding.slack_user_id, c.onboarding.welcome_message],
  );
}
