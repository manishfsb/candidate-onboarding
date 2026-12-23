import { mockNotes } from "../adapters/notetaker";
import { prepareStorage, saveFile } from "../adapters/storage";
import type { OfferTerms, ResearchResult, ScreeningResult } from "../contracts";
import { newToken, sha256 } from "../crypto";
import type { Status } from "../status";
import type { Db } from "./index";
import { simplePdf } from "./simple-pdf";

/** Fictional people and jobs. At least one candidate per status, so any phase can be built alone. */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 86_400_000;

const INTERVIEWERS = [
  { id: id(1), name: "Rachel Stone", email: "rachel.stone@example.com" },
  { id: id(2), name: "Marcus Lee", email: "marcus.lee@example.com" },
];

const JOBS = [
  {
    id: id(11),
    slug: "ai-product-operator",
    title: "AI Product Operator",
    team: "Operations",
    location: "Remote (US)",
    level: "Senior",
    status: "open",
    interviewer: id(1),
    summary: "Build and run the internal AI tools that our hiring, finance and support teams use every day.",
    responsibilities: [
      "Find slow manual work and replace it with reliable AI-assisted workflows",
      "Connect language models to tools such as Slack, calendars and our database",
      "Measure whether each tool saves time, and fix or remove the ones that do not",
      "Train non-technical teams to use what you build",
    ],
    requirements: [
      "4+ years in product, operations or engineering",
      "Has shipped at least one AI workflow that people use",
      "Comfortable with APIs, SQL and webhooks",
      "Clear written communication",
    ],
  },
  {
    id: id(12),
    slug: "backend-engineer-payroll",
    title: "Backend Engineer, Payroll",
    team: "Engineering",
    location: "New York, NY (hybrid)",
    level: "Mid-level",
    status: "open",
    interviewer: id(2),
    summary: "Build the services that calculate and send payroll correctly and on time.",
    responsibilities: [
      "Design and run payroll calculation services",
      "Build integrations with banks and tax agencies",
      "Write tests for money movement and edge cases",
      "Share the on-call rotation",
    ],
    requirements: [
      "3+ years of backend experience",
      "Strong TypeScript, Go or Java",
      "Good knowledge of Postgres and transactions",
      "Experience with payments, payroll or accounting is a plus",
    ],
  },
  {
    id: id(13),
    slug: "customer-success-manager",
    title: "Customer Success Manager",
    team: "Customer Success",
    location: "Remote (US or Canada)",
    level: "Mid-level",
    status: "open",
    interviewer: id(1),
    summary: "Help new customers launch, stay healthy and get value from the product.",
    responsibilities: [
      "Own onboarding for 20 to 30 customers",
      "Run regular reviews and spot accounts at risk",
      "Turn customer feedback into clear product requests",
    ],
    requirements: [
      "3+ years in customer success or account management",
      "Experience with HR, payroll or finance software",
      "Able to explain technical topics simply",
    ],
  },
  {
    id: id(14),
    slug: "product-designer",
    title: "Product Designer",
    team: "Design",
    location: "Remote (US)",
    level: "Senior",
    status: "paused",
    interviewer: id(2),
    summary: "Design clear tools for people who run payroll and HR.",
    responsibilities: ["Lead design from research to shipped product", "Maintain the design system"],
    requirements: ["5+ years of product design", "A portfolio of shipped business software"],
  },
];

interface Person {
  n: number;
  name: string;
  job: number;
  status: Status;
  score?: number;
  daysAgo: number;
  years: number;
  skills: string[];
  employers: string[];
  achievement: string;
  gap: string;
}

const PEOPLE: Person[] = [
  { n: 1, name: "Maya Torres", job: 11, status: "applied", daysAgo: 0, years: 6, skills: ["Python", "SQL", "Claude API", "Zapier"], employers: ["Brightwater Logistics", "Fernhill Labs"], achievement: "Built a support triage tool that cut first-reply time from 9 hours to 2", gap: "No payroll or HR experience" },
  { n: 2, name: "Daniel Reyes", job: 11, status: "screened", score: 52, daysAgo: 2, years: 2, skills: ["Excel", "Notion", "ChatGPT"], employers: ["Oakline Retail"], achievement: "Organized weekly reporting for 14 stores", gap: "No shipped AI workflow and no API experience" },
  { n: 3, name: "Priya Nair", job: 11, status: "shortlisted", score: 88, daysAgo: 3, years: 7, skills: ["TypeScript", "SQL", "Slack API", "Prompt design"], employers: ["Cobalt Payments", "Juniper Health"], achievement: "Automated invoice review, saving 30 hours a week", gap: "Little people-management experience" },
  { n: 4, name: "Tom Becker", job: 11, status: "shortlisted", score: 81, daysAgo: 3, years: 5, skills: ["Python", "Airtable", "OpenAI API", "SQL"], employers: ["Larkspur Media"], achievement: "Launched an internal search tool used by 200 people", gap: "Has not worked in a regulated industry" },
  { n: 5, name: "Grace Kim", job: 11, status: "in_interview", score: 91, daysAgo: 6, years: 8, skills: ["TypeScript", "Postgres", "Webhooks", "Claude API"], employers: ["Summit Payroll", "Harbor Analytics"], achievement: "Led a payroll integration used by 40 customers", gap: "Mostly small-company experience" },
  { n: 6, name: "Omar Haddad", job: 12, status: "in_interview", score: 84, daysAgo: 9, years: 5, skills: ["Go", "Postgres", "Kafka", "AWS"], employers: ["Trellis Bank", "Northgate Software"], achievement: "Rebuilt a payment ledger with zero downtime", gap: "Limited frontend work" },
  { n: 7, name: "Lena Fischer", job: 13, status: "offer", score: 86, daysAgo: 14, years: 6, skills: ["Onboarding", "Salesforce", "HR software"], employers: ["Peoplewise HR", "Quill Systems"], achievement: "Raised customer retention from 84% to 93%", gap: "No SQL" },
  { n: 8, name: "Samuel Wright", job: 12, status: "offer_signed", score: 90, daysAgo: 18, years: 7, skills: ["TypeScript", "Postgres", "Stripe API"], employers: ["Cedar Finance", "Bluefin Apps"], achievement: "Cut payment failures by 35%", gap: "No Go experience" },
  { n: 9, name: "Nina Petrova", job: 13, status: "onboarded", score: 85, daysAgo: 28, years: 4, skills: ["Account management", "Intercom", "Payroll software"], employers: ["Maplecrest Payroll"], achievement: "Managed 45 accounts with 98% renewal", gap: "Has not managed enterprise accounts" },
  { n: 10, name: "Kevin Brooks", job: 12, status: "rejected", score: 41, daysAgo: 8, years: 1, skills: ["HTML", "WordPress"], employers: ["Self-employed"], achievement: "Built 12 small business websites", gap: "No backend or database experience" },
];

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

function historyActor(to: Status, person: Person): [type: string, name: string, reason: string] {
  switch (to) {
    case "applied": return ["candidate", person.name, "Application submitted"];
    case "screened": return ["ai", "Claude", `Scored ${person.score}`];
    case "shortlisted": return ["ai", "Claude", `Score ${person.score} meets the threshold of 75`];
    case "in_interview": return ["system", "Scheduler", "Interview time confirmed"];
    case "offer": return ["human", "Rachel Stone", "Strong interview, team agrees"];
    case "offer_signed": return ["candidate", person.name, "Offer signed"];
    case "onboarded": return ["system", "Slack", "Joined the workspace"];
    case "rejected": return ["human", "Marcus Lee", "Role needs backend experience"];
  }
}

const slugOf = (p: Person) => p.name.toLowerCase().replace(/ /g, "-");
const emailOf = (p: Person) => `${p.name.toLowerCase().replace(/ /g, ".")}@example.com`;

function resumeFor(p: Person): Buffer {
  const job = JOBS.find((j) => j.id === id(p.job))!;
  return simplePdf([
    p.name,
    `${emailOf(p)} | linkedin.com/in/${slugOf(p)}-example`,
    "",
    "SUMMARY",
    `${p.years} years of experience. Applying for ${job.title}.`,
    "",
    "SKILLS",
    p.skills.join(", "),
    "",
    "EXPERIENCE",
    ...p.employers.map((e, i) => `${e}${i === 0 ? " (current)" : ""}`),
    "",
    "ACHIEVEMENTS",
    `- ${p.achievement}`,
    "",
    "EDUCATION",
    "BA, Example State University",
    "",
    "Fictional person, created for a demo.",
  ]);
}

/** Adds the demo data. Does nothing, and returns false, if any job already exists. */
export async function seed(db: Db): Promise<boolean> {
  if ((await db.query("select 1 from jobs limit 1")).length) return false;

  await prepareStorage();
  await Promise.all(PEOPLE.map((p) => saveFile(`${id(200 + p.n)}/resume.pdf`, resumeFor(p), "application/pdf")));

  return db.tx(async (t) => {
    // Two processes starting together must not both add the data.
    await t.query("select pg_advisory_xact_lock(7241)");
    if ((await t.query("select 1 from jobs limit 1")).length) return false;

    for (const i of INTERVIEWERS)
      await t.query("insert into interviewers (id, name, email) values ($1, $2, $3)", [i.id, i.name, i.email]);
    for (const j of JOBS)
      await t.query(
        `insert into jobs (id, slug, title, team, location, experience_level, summary, responsibilities,
           requirements, status, interviewer_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [j.id, j.slug, j.title, j.team, j.location, j.level, j.summary, j.responsibilities, j.requirements, j.status, j.interviewer],
      );
    for (const p of PEOPLE) await addPerson(t, p);
    await addInterviews(t);
    await addOffers(t);
    return true;
  });
}

async function addPerson(t: Db, p: Person) {
  const applicationId = id(200 + p.n);
  const submitted = new Date(Date.now() - p.daysAgo * DAY - 3_600_000);
  await t.query("insert into candidates (id, full_name, email) values ($1, $2, $3)", [id(100 + p.n), p.name, emailOf(p)]);
  await t.query(
    `insert into applications (id, candidate_id, job_id, status, linkedin_url, resume_path, resume_filename,
       resume_mime, screening_state, submitted_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, 'application/pdf', $8, $9, $9)`,
    [
      applicationId, id(100 + p.n), id(p.job), p.status, `https://www.linkedin.com/in/${slugOf(p)}-example`,
      `${applicationId}/resume.pdf`, `${slugOf(p)}-resume.pdf`, p.score === undefined ? "pending" : "done", submitted,
    ],
  );

  const path = pathTo(p.status);
  for (const [i, to] of path.entries()) {
    const at = new Date(submitted.getTime() + ((Date.now() - submitted.getTime()) * i) / path.length);
    await t.query(
      `insert into status_history (application_id, from_status, to_status, actor_type, actor_name, reason, created_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [applicationId, path[i - 1] ?? null, to, ...historyActor(to, p), at],
    );
  }
  if (p.score === undefined) return;

  const screening: ScreeningResult = {
    skills: p.skills,
    years_experience: p.years,
    education: ["BA, Example State University"],
    employers: p.employers,
    achievements: [p.achievement],
    score: p.score,
    strengths: [p.achievement, `Relevant skills: ${p.skills.slice(0, 2).join(", ")}`],
    gaps: [p.gap],
    rationale: `${p.name} has ${p.years} years of experience. ${p.achievement}. Main gap: ${p.gap}.`,
  };
  await t.query(
    `insert into screenings (application_id, score, threshold, result, model, is_mock)
     values ($1, $2, 75, $3, 'mock', true)`,
    [applicationId, p.score, JSON.stringify(screening)],
  );
  if (p.score < 75) return;

  const research: ResearchResult = {
    profiles: (["linkedin", "x"] as const).map((platform) => ({
      platform, url: null, confidence: "no_match" as const, match_reason: "Fictional candidate", findings: [],
    })),
    discrepancies: [],
    brief: `${p.name} brings ${p.years} years of experience, most recently at ${p.employers[0]}. Strongest result: ${p.achievement}. Ask about this gap: ${p.gap}.`,
  };
  await t.query("insert into research_profiles (application_id, result, model, is_mock) values ($1, $2, 'mock', true)", [
    applicationId, JSON.stringify(research),
  ]);
}

async function addInterview(
  t: Db,
  input: { person: number; interviewer: string; status: string; slots: Date[]; slotStatus: "held" | "confirmed" },
) {
  const { person, interviewer, slotStatus } = input;
  const interviewId = id(300 + person);
  const confirmed = slotStatus === "confirmed";
  await t.query(
    `insert into interviews (id, application_id, interviewer_id, status, candidate_token, interviewer_token,
       offered_at, calendar_event_id, meet_link, candidate_rsvp)
     values ($1, $2, $3, $4, $5, $6, now(), $7, $8, $9)`,
    [
      interviewId, id(200 + person), interviewer, input.status, newToken(), newToken(),
      confirmed ? `mock_interview_${person}` : null,
      confirmed ? `https://meet.example.com/demo-${person}` : null,
      confirmed ? "accepted" : "needs_action",
    ],
  );
  for (const start of input.slots)
    await t.query(
      `insert into interview_slots (interview_id, interviewer_id, starts_at, ends_at, status, hold_event_id)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        interviewId, interviewer, start, new Date(start.getTime() + 45 * 60_000), slotStatus,
        confirmed ? null : `mock_hold_${start.getTime()}`,
      ],
    );
  return interviewId;
}

async function addInterviews(t: Db) {
  // Priya is choosing a time. Tom needs the same interviewer, so he must be offered other times.
  await addInterview(t, {
    person: 3, interviewer: id(1), status: "awaiting_candidate", slotStatus: "held",
    slots: [businessDay(1, 14), businessDay(1, 18, 30), businessDay(2, 15)],
  });
  await addInterview(t, {
    person: 5, interviewer: id(1), status: "confirmed", slotStatus: "confirmed", slots: [businessDay(1, 16)],
  });

  // Omar's feedback contains a remark about age, for the Phase 4 bias check to find.
  const finished = [
    { person: 6, by: INTERVIEWERS[1], day: -2, notes: "Clear explanation of the ledger project and how he tested it. He is young and energetic, so he would fit our culture. Did not get to SQL tuning." },
    { person: 7, by: INTERVIEWERS[0], day: -6, notes: "Gave specific retention numbers and explained how she handled two at-risk accounts." },
    { person: 8, by: INTERVIEWERS[1], day: -9, notes: "Walked through payment retries in detail and found the bug in our sample code." },
    { person: 9, by: INTERVIEWERS[0], day: -15, notes: "Good examples of renewal conversations. Asked useful questions about our onboarding." },
  ];
  for (const { person, by, day, notes } of finished) {
    const interviewId = await addInterview(t, {
      person, interviewer: by.id, status: "completed", slotStatus: "confirmed", slots: [businessDay(day, 15)],
    });
    const transcript = mockNotes(`mock_meeting_${person}`);
    await t.query(
      `insert into transcripts (interview_id, external_id, source, content, summary, is_mock)
       values ($1, $2, 'fireflies', $3, $4, true)`,
      [interviewId, transcript.externalId, transcript.content, transcript.summary],
    );
    await t.query("insert into feedback (interview_id, author, recommendation, notes) values ($1, $2, 'hire', $3)", [
      interviewId, by.name, notes,
    ]);
  }
}

async function addOffer(t: Db, person: number, salary: number, manager: (typeof INTERVIEWERS)[number], signed: boolean) {
  const p = PEOPLE.find((x) => x.n === person)!;
  const terms: OfferTerms = {
    job_title: JOBS.find((j) => j.id === id(p.job))!.title,
    start_date: businessDay(15, 14).toISOString().slice(0, 10),
    base_salary: salary,
    currency: "USD",
    compensation_structure: "Paid twice a month",
    equity: "4,000 stock options over four years",
    manager_name: manager.name,
    manager_email: manager.email,
  };
  const letter = [
    `Dear ${p.name},`,
    `We are pleased to offer you the position of ${terms.job_title}, reporting to ${manager.name}. Your start date is ${terms.start_date}. Your base salary is $${salary.toLocaleString("en-US")} a year, paid twice a month, with ${terms.equity}.`,
    "This letter is a demo and not a real offer.",
    `Sincerely,\n${manager.name}`,
  ].join("\n\n");
  await t.query(
    `insert into offers (id, application_id, status, terms, letter_text, letter_hash, sign_token, reviewed_by,
       reviewed_at, sent_at, signed_at, signature_name, signer_ip)
     values ($1, $2, $3, $4, $5, $6, $7, $8, now(), now(), $9, $10, $11)`,
    [
      id(400 + person), id(200 + person), signed ? "signed" : "sent", JSON.stringify(terms), letter, sha256(letter),
      newToken(), manager.name, signed ? new Date() : null, signed ? p.name : null, signed ? "203.0.113.10" : null,
    ],
  );
}

async function addOffers(t: Db) {
  await addOffer(t, 7, 92000, INTERVIEWERS[0], false);
  await addOffer(t, 8, 148000, INTERVIEWERS[1], true);
  await addOffer(t, 9, 88000, INTERVIEWERS[0], true);
  await t.query(
    `insert into onboarding (application_id, invite_sent_at, slack_user_id, joined_at, welcome_message, welcome_sent_at, hr_notified_at)
     values ($1, now(), 'UMOCKNINA', now(), 'Welcome, Nina! (demo)', now(), now())`,
    [id(209)],
  );
}
