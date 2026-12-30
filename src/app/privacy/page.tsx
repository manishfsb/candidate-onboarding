import type { Metadata } from "next";
import { BackLink } from "@/features/portal/job-ui";
import styles from "@/features/portal/portal.module.css";

export const metadata: Metadata = {
  title: "Privacy | Careers",
  description: "What this demo hiring site collects, how it is used, and how to have it deleted.",
};

const SECTIONS: { heading: string; text?: string; items?: string[] }[] = [
  {
    heading: "This is a demonstration",
    text: "This site is a demo of a hiring pipeline. It is not Niural's official careers site, and applying here does not apply for a real job. Please do not send sensitive information.",
  },
  {
    heading: "What we collect",
    items: [
      "Your name, email address, LinkedIn link and résumé, plus a phone number and portfolio link if you give them.",
      "Whether you need work visa sponsorship now or may need it in the future.",
      "Messages you send us, the interview times you choose and your time zone.",
      "Links and a note about your work, if you choose to add them on your interview page. The hiring team sees them. They do not affect your score.",
      "Your answers to calendar invites, and notes made by the people reviewing your application.",
    ],
  },
  {
    heading: "How we use it",
    items: [
      "When you choose a résumé on the Careers page or the application form, Claude reads it to suggest roles or fill in your details. We do not save it until you submit an application, and the suggestions are not shown to the hiring team.",
      "To review your application, arrange interviews and write to you about them.",
      "We save your sponsorship answer with this application for onboarding planning. It does not affect résumé matching or scoring.",
      "An AI model, Claude, reads your résumé and messages. It scores the résumé against the job, helps to schedule interviews and compares the interview transcript with the job.",
      "For shortlisted applications, Claude may look up public professional information, such as a GitHub profile. We may ask GitHub which public account uses your email address.",
      "AI does not reject applicants or make offers. A person decides that.",
    ],
  },
  {
    heading: "Who processes it",
    text: "We do not sell your information or use it for advertising. These services process it so that the site can work:",
    items: [
      "Supabase stores applications and résumés.",
      "Anthropic provides Claude.",
      "Google sends our emails and calendar invites and hosts video calls.",
      "Fireflies, a notetaker, may join an interview to write a transcript. You can ask us not to record.",
      "Vercel hosts this site.",
    ],
  },
  {
    heading: "Google account access",
    text: "The site uses one Google account of its own to send email and to manage interview events on the interviewers' calendars. It never asks applicants for access to their Google account.",
  },
  {
    heading: "Deleting your information",
    text: "Reply to any email you received from us and ask. We will delete your application, résumé and messages. Everything is deleted when the demo ends.",
  },
];

export default function PrivacyPage() {
  return (
    <article className={styles.portal}>
      <BackLink />
      <div className="max-w-3xl leading-7 text-slate-700">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Privacy</h1>
        <p className="mt-2 text-sm text-slate-600">Last updated December 26, 2026</p>
        {SECTIONS.map(({ heading, text, items }) => (
          <section key={heading} className="mt-7 space-y-3">
            <h2 className="text-xl font-bold text-slate-900">{heading}</h2>
            {text && <p>{text}</p>}
            {items && (
              <ul className="list-disc space-y-1.5 pl-5 marker:text-blue-600">
                {items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            )}
          </section>
        ))}
      </div>
    </article>
  );
}
