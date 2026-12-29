import type { Db } from "@/lib/db";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import type { Region } from "./letter";

/** What the job post says about pay. `kind` is "target" when the amount includes commission, so it is not base pay. */
export interface Pay { quote: string; low: number; high: number; kind: "year" | "hour" | "target" }

export interface JobPost {
  pay: Pay | null;
  /** The sentence that offers equity. Empty when the post does not clearly offer it. */
  equity: string;
  /** Empty when the post names several places, so a person has to choose. */
  location: string;
  locationHint: string;
  region: Region | "";
  /** The job's own words about pay, when they are not clearly in US dollars. A person then enters the pay and the currency. */
  otherPay?: string;
}

const RANGE = /\$\s?([\d,]+(?:\.\d+)?)\s*(k\b)?(?:\s*(?:-|–|—|to)\s*\$?\s?([\d,]+(?:\.\d+)?)\s*(k\b)?)?(?!\s*[MB+\d])/i;
const ABOUT_PAY = /\b(salary|wage|pay|compensation|OTE|per (year|hour))\b/i;
const amount = (digits: string, thousands: boolean) => Number(digits.replaceAll(",", "")) * (thousands ? 1000 : 1);

/** "No OTE" and "plus commission": the words are there, but the amount does not include it. */
const NOT_INCLUDED = /\b(?:no|not|non|without|excl\w*|before|plus)\b[^.;]{0,25}\b(?:OTE|on[- ]target|commissions?)\b/i;

const sentences = (text: string) => text.split(/(?<=[.!?;])\s+|\n/);
const CODES = "CAD|AUD|NZD|SGD|HKD|EUR|GBP|CHF|SEK|NOK|DKK|PLN|INR|NPR|JPY|CNY|MXN|BRL|ZAR|AED|Rs";
/** An amount in another currency, such as "CAD $80,000", "C$80,000", "$80,000 CAD" or "€60,000". */
const OTHER_CURRENCY = new RegExp(`[€£¥₹]\\s?\\d|\\d\\s?k?\\s?[€£¥₹]|\\b(?:C|CA|A|AU|NZ|S|SG|HK|MX)\\$|\\b(?:${CODES})\\b\\.?\\s?\\$?\\s?\\d|\\d\\s?k?\\s?(?:${CODES})\\b|\\b(?:Canadian|Australian|Singapore|New Zealand|Hong Kong) dollars?\\b`, "i");
/** `ownPay`: the text is only about pay, so "All amounts in CAD" counts too. Elsewhere, CAD can be a drawing program. */
export const isOtherCurrency = (text: string, ownPay = false) => OTHER_CURRENCY.test(text) || (ownPay && new RegExp(`\\b(?:${CODES})\\b`).test(text));
/** Money that is not base pay, or not only base pay. */
const EXTRA = /\btotal\b|\bearnings\b|\bpackage\b|bonus|incentive|variable|stipend|allowance|reimburs|relocation|commission|per diem|budget|premium|refund|award/i;
const TARGET = /\bOTE\b|\bon[- ]target\b/i;
const HOURLY = /\b(per|an) hour\b|\bhourly\b|\/\s?h(ou)?r/i;
const OTHER_PERIOD = /\b(per|a) (month|week|day)\b|\b(monthly|weekly|daily)\b|\/\s?(mo|month|wk|week|day)\b/i;
/** Base pay outside these amounts is a misread, such as an hourly rate read as a yearly salary. */
const PLAUSIBLE = { year: [10_000, Infinity], hour: [1, 1_000], target: [10_000, Infinity] };

const PAY_HEADING = /compensation|salary|pay/i;
/** The words of a line that give pay in another currency. */
const foreignPay = (heading: string, text: string) => PAY_HEADING.test(heading)
  ? (isOtherCurrency(text, true) ? [text] : []) : sentences(text).filter((part) => ABOUT_PAY.test(part) && isOtherCurrency(part));

/** Returns pay only when the post names one clear amount. Otherwise a person enters it. */
export function findPay(lines: { heading?: string; text: string }[]): Pay | null {
  const found: (Pay & { labelled: boolean })[] = [];
  let extras = false;
  for (const { heading = "", text } of lines) {
    const titled = PAY_HEADING.test(heading);
    // Company descriptions name funding and revenue, which are not pay.
    if (!titled && /series [a-e]\b|revenue/i.test(text)) continue;
    // Its dollars are not US dollars either.
    if (foreignPay(heading, text).length) {
      extras = true;
      continue;
    }
    for (const sentence of sentences(text)) {
      const matches = [...sentence.matchAll(new RegExp(RANGE, "gi"))];
      if (!matches.length || (!titled && !ABOUT_PAY.test(sentence))) continue;
      if (NOT_INCLUDED.test(sentence)) { extras = true; continue; }
      if (matches.length > 1 || OTHER_PERIOD.test(sentence) || (EXTRA.test(sentence) && !TARGET.test(sentence))) {
        extras = true;
        continue;
      }
      const [quote, low, lowK, high, highK] = matches[0];
      // "$80 - 120K" means 80K.
      const from = amount(low, Boolean(lowK || (highK && Number(low) < 1000)));
      const to = high ? amount(high, Boolean(highK)) : from;
      const labelled = /salary|wage|annual|per year|\bbase\b/i.test(sentence);
      // The sentence decides first. The rest of the paragraph helps only when the sentence gives no label.
      const kind = TARGET.test(sentence) ? "target" : HOURLY.test(sentence) ? "hour"
        : labelled ? "year" : TARGET.test(text) ? "target" : HOURLY.test(text) ? "hour" : "year";
      const [least, most] = PLAUSIBLE[kind];
      if (Math.min(from, to) < least || Math.max(from, to) > most) continue;
      found.push({ quote: quote.trim(), low: Math.min(from, to), high: Math.max(from, to), kind, labelled });
    }
  }
  const base = found.filter(({ kind, labelled }) => kind !== "target" && (labelled || !extras));
  const [first, ...rest] = base.length ? base : found.filter(({ kind }) => kind === "target");
  if (!first || rest.some(({ low, high, kind }) => low !== first.low || high !== first.high || kind !== first.kind)) return null;
  return { quote: first.quote, low: first.low, high: first.high, kind: first.kind };
}

const EQUITY_WORDS = /\bequity\b|\bstock options?\b/i;
/** Wording that rules equity out, or leaves it open. */
const NEGATIVE = /\b(no|not|without|never|nor|except|unavailable|ineligible|exclud\w*|only|instead|rather than|in (lieu|place) of|but|however|may|might|could|if|future|later|depend\w*|discretion\w*)\b|n[’']t\b/i;
const OFFERED = /\b(offers?|receive|plus|in addition to|eligible for|competitive|attractive)\b/i;
/** Equity as a subject of the work, or in another meaning. */
const OTHER_EQUITY = /inclusion|diversity|(private|pay|brand|health) equity|experience|knowledge|administ|manag(e|ing)|clients?|customers?/i;

/** The sentence that offers equity, or empty. One sentence that rules it out or leaves it open is enough to leave it empty. */
export function findEquity(texts: string[]): string {
  const about = texts.flatMap(sentences).filter((sentence) => EQUITY_WORDS.test(sentence));
  if (about.some((sentence) => NEGATIVE.test(sentence))) return "";
  return about.find((sentence) => OFFERED.test(sentence) && !OTHER_EQUITY.test(sentence))?.trim() ?? "";
}

export function readPost(job: { id: string; location: string; summary: string; responsibilities: string[]; requirements: string[]; pay?: string | null }): JobPost {
  const posting = snapshot.jobs.find(({ id }) => id === job.id);
  const lines = [
    ...(posting?.sections ?? []).flatMap((s: { heading?: string; paragraphs?: string[]; bullets?: string[] }) =>
      [...(s.paragraphs ?? []), ...(s.bullets ?? [])].map((text) => ({ heading: s.heading, text }))),
    ...[job.summary, ...job.responsibilities, ...job.requirements].map((text) => ({ text })),
    ...(job.pay ? [{ heading: "Compensation", text: job.pay }] : []),
  ];
  const several = / or /i.test(job.location);
  const us = /New York|San Francisco|United States|\bUSA?\b/i.test(job.location);
  // "$" means US dollars only when the pay or the place says so. Many countries have a dollar.
  const own = job.pay && (isOtherCurrency(job.pay, true) || !(us || /\bUSD\b|\bUS\s?\$/i.test(job.pay))) ? job.pay : "";
  const pay = own ? null : findPay(lines);
  const otherPay = own || (pay ? "" : lines.flatMap(({ heading = "", text }: { heading?: string; text: string }) => foreignPay(heading, text))[0]);
  return {
    ...(otherPay && { otherPay }),
    pay,
    equity: findEquity(lines.map(({ text }) => text)),
    location: several ? "" : job.location,
    locationHint: job.location,
    region: us ? "us" : /Nepal|India/i.test(job.location) ? "other" : "",
  };
}

export async function loadJobPost(db: Db, applicationId: string): Promise<JobPost> {
  const [job] = await db.query<Parameters<typeof readPost>[0]>(
    `select j.id, j.location, j.summary, j.responsibilities, j.requirements, j.pay
     from applications a join jobs j on j.id=a.job_id where a.id=$1`, [applicationId]);
  return readPost(job);
}

/** Our guess at a usual startup grant. The job posts promise equity but give no amounts. */
export const EQUITY = "You will be granted options to buy shares of Niural common stock, subject to approval by the board of directors. The options vest over four years: 25 percent after your first year, then in equal monthly parts over the next three years. The number of options and the price per share will be stated in your option agreement.";

/** `text` has a word that changes what the amount means, and `amount` lost it. */
export const losesMeaning = (text: string, amount: string) => [TARGET, EXTRA].some((rule) => rule.test(text) && !rule.test(amount));

export function suggest(post: JobPost) {
  const { pay } = post;
  return {
    base_salary: pay && pay.kind !== "target" ? pay.high : undefined,
    pay_period: pay?.kind === "hour" ? "hour" as const : "year" as const,
    currency: post.region === "other" || post.otherPay ? undefined : "USD",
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
  if (post.otherPay) return `From the job post: ${post.otherPay}. Enter the base pay and the currency.`;
  if (!pay) return "We found no single clear base pay in the job post. Enter the base pay.";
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
