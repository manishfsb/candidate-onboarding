/** Text about the company for jobs that are written in the dashboard. Niural's own 33 posts keep their original text. */

/** The wording that most of Niural's posts use. */
export const ABOUT_NIURAL = "Niural is the AI-native platform that unifies payroll, compliance, HR, and financial operations into a single platform, enabling companies to hire, pay, and manage teams across 150+ countries with speed, accuracy, and intelligence. Backed by Marathon, M13, and Inspired Capital, Niural is redefining the future of work and intelligent finance.";

/** Used when Claude cannot write a "Why Niural". It says only what is in ABOUT_NIURAL and in the job. */
export function standardWhy({ title, team }: { title: string; team: string }) {
  const where = /\bteam$/i.test(team.trim()) ? team.trim() : `${team.trim()} team`;
  return `As ${title.trim()} on the ${where}, you will work on one platform for payroll, compliance, HR, and finance. Companies use it to hire, pay, and manage people across 150+ countries, so careful work in this role reaches teams around the world.`;
}
