import Link from "next/link";
import type { Job, Listing } from "./jobs";
import styles from "./portal.module.css";

const paths = {
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5",
  sales: "M3 18l7-7 4 4 7-9m-7 0h7v7",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  team: "M4 20v-3a4 4 0 0 1 4-4h3a4 4 0 0 1 4 4v3M9.5 3a3.5 3.5 0 1 1 0 7 3.5 3.5 0 1 1 0-7M16 4a3 3 0 0 1 0 6m1 3q4 0 4 5v2",
  pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  level: "M5 20v-4m7 4V10m7 10V4",
  code: "m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
  layers: "m12 2 10 5-10 5L2 7ZM2 12l10 5 10-5M2 17l10 5 10-5",
  chat: "M21 11a9 8 0 0 1-9 8l-4-.5L3 21l1.4-5.7A9 8 0 1 1 21 11ZM8 10q4 6 8 0",
  upload: "M12 16V3m-5 5 5-5 5 5M4 15v4q0 2 2 2h12q2 0 2-2v-4",
  check: "m4 12 5 5L20 6",
  down: "m6 9 6 6 6-6",
};

export function Icon({ name, className = "size-4" }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

export function JobInfo({ job }: { job: Listing }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-slate-600">
      <span className="flex items-center gap-1.5"><Icon name="team" />{job.team}</span>
      <span className="flex items-center gap-1.5"><Icon name="pin" />{job.location}</span>
      <span className="flex items-center gap-1.5"><Icon name="level" />{job.experience_level}</span>
    </div>
  );
}

export function BackLink({ href = "/careers", children = "All open roles" }) {
  return (
    <Link href={href} className="mb-6 inline-flex min-h-10 items-center gap-2 text-sm font-medium text-blue-800 hover:underline">
      <Icon name="arrow" className="size-4 rotate-180" />{children}
    </Link>
  );
}

export function Unavailable({ job }: { job: Job }) {
  return (
    <div className={styles.portal}>
      <BackLink />
      <h1 className="mb-3 text-3xl font-bold">{job.title}</h1>
      <p>This role is {job.status} and is no longer accepting applications.</p>
    </div>
  );
}
