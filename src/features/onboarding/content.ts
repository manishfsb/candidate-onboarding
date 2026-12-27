/**
 * What a new hire reads on the onboarding page. The text is a sample until Niural's own is added.
 * Benefits come from the signed letter, so the page cannot promise something else.
 */

import type { OnboardingCheck } from "@/lib/status";

export type Country = "us" | "nepal" | "india";

export interface Hire {
  /** The title in the signed offer. */
  title: string;
  /** The title of the job post. It says "Night Shift" or "Intern" even if the offer's title does not. */
  jobTitle: string;
  team: string;
  workLocation: string;
  startDate: string; // yyyy-mm-dd
  managerName: string;
  managerEmail: string;
  letter: string;
}

/** "joined": can be read right after joining Slack. "onboarded": opens once every check has cleared. */
export type Stage = "joined" | "onboarded";

export interface Section {
  id: string;
  title: string;
  stage: Stage;
  text?: string;
  items?: string[];
  /** Sample wording that Niural has to confirm before real use. */
  sample: boolean;
}

/** Null when the location names no known country, or more than one. HR then confirms the paperwork. */
export function countryOf(workLocation: string): Country | null {
  const found = ([
    ["us", /New York|San Francisco|United States|\bUSA?\b/i],
    ["nepal", /\bNepal\b/i],
    ["india", /\bIndia\b/i],
  ] as const).filter(([, words]) => words.test(workLocation));
  return found.length === 1 ? found[0][0] : null;
}

/** The benefits paragraph of the signed letter, word for word. */
export function signedBenefits(letter: string): string | null {
  const blocks = letter.split("\n\n");
  const heading = blocks.indexOf("Benefits");
  return heading < 0 ? null : blocks[heading + 1] ?? null;
}

const PAPERWORK: Record<Country, string[]> = {
  us: [
    "Form I-9: fill in your part by the end of your first day. Show your documents within three business days of your start date. You choose which of the accepted documents to show.",
    "Form W-4 for federal tax, and a state tax form if your state has one.",
    "Bank details for your pay.",
    "Benefits enrollment. HR will send you the plans and the last day to choose.",
  ],
  nepal: [
    "Proof of identity and of your right to work in Nepal.",
    "Your Permanent Account Number (PAN) for tax.",
    "Your Social Security Fund details, if you are already enrolled.",
    "Bank details for your pay.",
  ],
  india: [
    "Proof of identity and of your right to work in India.",
    "Your Permanent Account Number (PAN) for tax.",
    "Your Universal Account Number (UAN) for the provident fund, if you have one.",
    "Bank details for your pay.",
  ],
};
const PAPERWORK_UNKNOWN = ["HR will send you the list for the country where you will work."];

interface TeamBlock { about: string; meet: string[] }

const TEAMS: Record<string, TeamBlock> = {
  Sales: {
    about: "The sales team brings new companies to Niural.",
    meet: ["A colleague who can take you along to customer calls", "Someone from Implementation, who takes over after a sale", "Someone from Product, for questions about what we can offer"],
  },
  Marketing: {
    about: "The marketing team helps companies find and understand Niural.",
    meet: ["Someone from Sales, to hear what customers ask", "Someone from Product, to learn what is coming next", "The person who approves public content"],
  },
  Product: {
    about: "The product team decides what we build and checks that it helps customers.",
    meet: ["An engineer who works on your area", "Someone from Customer Success, to hear what customers struggle with", "A designer or product manager you will work with"],
  },
  Operations: {
    about: "The operations team keeps payroll, benefits and daily work running correctly.",
    meet: ["A colleague who does the same work", "Someone from Customer Success, who passes on customer requests", "The person who approves exceptions"],
  },
  "Customer Success": {
    about: "The customer success team helps customers after they join Niural.",
    meet: ["A colleague who can show you real customer cases", "Someone from Operations, who solves payroll and benefits problems", "Someone from Product, who collects customer feedback"],
  },
  Engineering: {
    about: "The engineering team builds and runs Niural's software.",
    meet: ["The colleague who will review your first change", "The product manager for your area", "Someone who can explain how we release and fix problems"],
  },
  Implementation: {
    about: "The implementation team sets up new customers and moves their data to Niural.",
    meet: ["A colleague who is setting up a customer now", "Someone from Sales, who hands over new customers", "Someone from Customer Success, who takes over after setup"],
  },
};
const ANY_TEAM: TeamBlock = {
  about: "Your manager will introduce the team and its work.",
  meet: ["A colleague who does similar work", "Someone from a team you will work with often"],
};

/** The private Slack channel that opens once every check has cleared. */
export const teamChannel = (team: string) =>
  `team-${team.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "general"}`;

export function jobTypes({ title, jobTitle, workLocation }: Pick<Hire, "title" | "jobTitle" | "workLocation">) {
  const titles = `${title} ${jobTitle}`;
  return {
    nightShift: /\bnight shift\b/i.test(titles),
    intern: /\bintern(ship)?\b/i.test(titles),
    remote: /\bremote\b/i.test(workLocation),
  };
}

const longDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });

/** The page for one person. Claude's welcome and first tasks are added separately. */
export function onboardingPage(hire: Hire): Section[] {
  const country = countryOf(hire.workLocation);
  const type = jobTypes(hire);
  const team = Object.hasOwn(TEAMS, hire.team) ? TEAMS[hire.team] : ANY_TEAM;
  const benefits = signedBenefits(hire.letter);
  const place = type.remote
    ? "You will work remotely. HR will send your equipment details and the link for your first call."
    : `You will work at: ${hire.workLocation}. HR will send the address, the time to arrive and who will meet you.`;

  return [
    {
      id: "now", title: "Before you start", stage: "joined", sample: true,
      items: [
        "Agree to the background check when you get the request, and send your references.",
        "Sign the employee agreement. It covers confidentiality and who owns the work.",
        "Tell HR early if you need a visa or work permit.",
        "Your team's channels open after your checks are complete. Until then, you can use this page and the welcome channel.",
      ],
    },
    {
      id: "first-day", title: "Your first day", stage: "joined", sample: true,
      text: `You start on ${longDate(hire.startDate)}. ${place}`,
      items: [
        ...(type.nightShift ? ["You work the night shift. Your manager will confirm your hours and time zone before you start."] : []),
        ...(type.intern ? ["Your manager will agree on the goals and end date of your internship with you."] : []),
      ],
    },
    {
      id: "paperwork", title: "Paperwork", stage: "joined", sample: true,
      text: "HR will send you a secure way to share these. Never send ID documents, tax numbers or bank details in Slack or by email.",
      items: country ? PAPERWORK[country] : PAPERWORK_UNKNOWN,
    },
    {
      id: "benefits", title: "Benefits", stage: "joined", sample: false,
      text: benefits ?? "Your signed offer letter describes your benefits. HR can answer questions about them.",
    },
    {
      id: "policies", title: "How we work", stage: "joined", sample: true,
      items: [
        "Treat everyone with respect. Report harassment or discrimination to HR. You will not be punished for reporting in good faith.",
        "Customer pay and personal data are confidential. Open only what your work needs.",
        "Use a password manager and two-step sign-in for every work account.",
        "Report a lost device, a strange email or a mistake with data right away.",
      ],
    },
    {
      id: "help", title: "Who to ask", stage: "joined", sample: true,
      text: `Ask HR about checks, paperwork and benefits. Ask ${hire.managerName} (${hire.managerEmail}) about your role and your first week.`,
    },
    {
      id: "team", title: `Your team: ${hire.team}`, stage: "onboarded", sample: true,
      text: `${team.about} Your team's channel is #${teamChannel(hire.team)}. In your first week, meet:`,
      items: team.meet,
    },
  ];
}

export interface Check { id: OnboardingCheck; label: string; why: string }

/**
 * The conditions in the signed letter, and nothing more. Everyone gets the same list: choosing who to check
 * by nationality would be discrimination. A visa or permit is part of the right to work.
 */
export const CHECKS: Check[] = [
  { id: "agreement", label: "Employee agreement signed", why: "Confidentiality and ownership of work" },
  { id: "background", label: "Background check", why: "Needs the hire's written consent, and only as local law allows" },
  { id: "references", label: "Professional references", why: "As local law allows" },
  { id: "right_to_work", label: "Identity and right to work", why: "Includes a visa or permit if the hire needs one" },
];
