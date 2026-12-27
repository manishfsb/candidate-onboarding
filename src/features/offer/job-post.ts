import type { Db } from "@/lib/db";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import { ScreeningResult } from "@/lib/contracts";
import type { Region } from "./letter";

/** What the job post says about pay. `kind` is "target" when the amount includes commission, so it is not base pay. */
export interface Pay { quote: string; low: number; high: number; kind: "year" | "hour" | "target" }

export interface JobPost {
  summary: string;
  pay: Pay | null;
  equity: boolean;
  /** Empty when the post names several places, so a person has to choose. */
  location: string;
  locationHint: string;
  region: Region | "";
}

const RANGE = /\$\s?([\d,]+(?:\.\d+)?)\s*(k\b)?(?:\s*(?:-|–|—|to)\s*\$?\s?([\d,]+(?:\.\d+)?)\s*(k\b)?)?(?!\s*[MB+\d])/i;
const ABOUT_PAY = /\b(salary|wage|pay|compensation|OTE|per (year|hour))\b/i;
const amount = (digits: string, thousands: boolean) => Number(digits.replaceAll(",", "")) * (thousands ? 1000 : 1);

export function findPay(lines: { heading?: string; text: string }[]): Pay | null {
  for (const { heading = "", text } of lines) {
    // Company descriptions name funding and revenue, which are not pay.
    if (!/compensation|salary|pay/i.test(heading) && (!ABOUT_PAY.test(text) || /series [a-e]\b|revenue/i.test(text))) continue;
    const found = RANGE.exec(text);
    if (!found) continue;
    const [quote, low, lowK, high, highK] = found;
    // "$80 - 120K" means 80K.
    const from = amount(low, Boolean(lowK || (highK && Number(low) < 1000)));
    const to = high ? amount(high, Boolean(highK)) : from;
    const kind = /\bOTE\b|on-target/i.test(text) ? "target" : /per hour|hourly|\/\s?h(ou)?r/i.test(text) ? "hour" : "year";
    return { quote: quote.trim(), low: Math.min(from, to), high: Math.max(from, to), kind };
  }
  return null;
}

const offersEquity = (text: string) => /\bequity\b|\bstock options\b/i.test(text) && !/equity (and|&) inclusion|diversity/i.test(text);

export function readPost(job: { id: string; location: string; summary: string; responsibilities: string[]; requirements: string[] }): JobPost {
  const posting = snapshot.jobs.find(({ id }) => id === job.id);
  const lines = [
    ...(posting?.sections ?? []).flatMap((s: { heading?: string; paragraphs?: string[]; bullets?: string[] }) =>
      [...(s.paragraphs ?? []), ...(s.bullets ?? [])].map((text) => ({ heading: s.heading, text }))),
    ...[job.summary, ...job.responsibilities, ...job.requirements].map((text) => ({ text })),
  ];
  const several = / or /i.test(job.location);
  return {
    summary: job.summary,
    pay: findPay(lines),
    equity: lines.some(({ text }) => offersEquity(text)),
    location: several ? "" : job.location,
    locationHint: job.location,
    region: /New York|San Francisco|United States|\bUSA?\b/i.test(job.location) ? "us" : /Nepal|India/i.test(job.location) ? "other" : "",
  };
}

/** The job post, and what the candidate's resume says. Screening opinions such as the score are left out. */
export async function loadJobPost(db: Db, applicationId: string): Promise<{ post: JobPost; facts: string[] }> {
  const [job] = await db.query<Parameters<typeof readPost>[0]>(
    `select j.id, j.location, j.summary, j.responsibilities, j.requirements
     from applications a join jobs j on j.id=a.job_id where a.id=$1`, [applicationId]);
  const [screening] = await db.query<{ result: unknown }>(
    "select result from screenings where application_id=$1 order by id desc limit 1", [applicationId]);
  const resume = ScreeningResult.safeParse(screening?.result).data;
  return {
    post: readPost(job),
    facts: resume ? [...new Set([...resume.achievements, ...resume.skills, ...resume.employers].map((f) => f.trim()).filter(Boolean))].slice(0, 30) : [],
  };
}

/** Our guess at a usual startup grant. The job posts promise equity but give no amounts. */
export const EQUITY = "You will be granted options to buy shares of Niural common stock, subject to approval by the board of directors. The options vest over four years: 25 percent after your first year, then in equal monthly parts over the next three years. The number of options and the price per share will be stated in your option agreement.";

export function suggest(post: JobPost) {
  const { pay } = post;
  return {
    base_salary: pay && pay.kind !== "target" ? pay.high : undefined,
    pay_period: pay?.kind === "hour" ? "hour" as const : "year" as const,
    currency: post.region === "other" ? undefined : "USD",
    compensation_structure: pay?.kind === "target"
      ? `Paid twice a month. Your on-target earnings are up to USD ${pay.high.toLocaleString("en-US")} per year. This includes base pay and the commission you earn under Niural's sales commission plan.`
      : "Paid twice a month.",
    equity: post.equity ? EQUITY : undefined,
    work_location: post.location || undefined,
    region: post.region || undefined,
  };
}

export function payNote(post: JobPost): string {
  const { pay } = post;
  if (!pay) return "The job post lists no pay. Enter the base pay.";
  if (pay.kind === "target") return `The job post lists ${pay.quote} in on-target earnings, which include commission. Enter the base pay.`;
  return `From the job post: ${pay.quote}${pay.kind === "hour" ? " per hour" : ""}. The highest amount is filled in.`;
}

/** Shown to the reviewer when the pay in the letter does not fit the job post. */
export function payWarning(post: JobPost, terms: { base_salary: number; pay_period: string; currency: string }): string | null {
  const { pay } = post;
  if (!pay) return null;
  if (terms.currency !== "USD") return `The job post lists pay in USD (${pay.quote}), but this letter uses ${terms.currency}.`;
  if (pay.kind === "target") return terms.pay_period === "year" && terms.base_salary < pay.high ? null
    : `Base pay should be below the ${pay.quote} in on-target earnings, which include commission.`;
  if (terms.pay_period !== pay.kind) return `The job post lists pay per ${pay.kind}, but this letter pays per ${terms.pay_period}.`;
  if (terms.base_salary > pay.high || terms.base_salary < pay.low) return `Base pay is outside the ${pay.quote} in the job post.`;
  return null;
}
