import Link from "next/link";
import type { Job, Listing } from "./jobs";
import styles from "./portal.module.css";

const paths = {
  app: "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM3 9h18M10 9v12",
  flow: "M9 3h6v6H9zM2 16h6v6H2zM16 16h6v6h-6zM12 9v3m-7 4v-4h14v4",
  plug: "M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v4",
  external: "M6 18 18 6M7 6h11v11",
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
  star: "M9.6 3c1.1 6.7 2.2 7.8 8.6 9-6.4 1.2-7.5 2.3-8.6 9C8.5 14.3 7.4 13.2 1 12c6.4-1.2 7.5-2.3 8.6-9ZM19 1v6m-3-3h6m-3 13v4m-2-2h4",
  document: "M6 2.5h8l5 5v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2Zm7 .5v5h5M8 12h7m-7 4h6",
  swap: "M4 7h16l-4-4m4 14H4l4 4",
  confirmed: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 12l3 3 5-6",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v5m0-9v.3",
  shield: "m12 2 8 3v6c0 4.5-2.8 8-8 11-5.2-3-8-6.5-8-11V5l8-3Zm-4 9 3 3 5-5",
  cloud: "M6 18a5 5 0 0 1-.5-9.98A7 7 0 0 1 19 10a4.2 4.2 0 0 1-1 8M12 22V11m-4 4 4-4 4 4",
};

export function Icon({ name, className = "size-4" }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

export function TeamIcon({ team }: { team: string }) {
  const [background, icon] = team === "Engineering" ? ["bg-emerald-50 text-teal-700", "code"] as const
    : team === "Sales" ? ["bg-sky-50 text-sky-700", "sales"] as const
    : team === "Product" ? ["bg-violet-50 text-violet-700", "layers"] as const
    : team === "Customer Success" ? ["bg-orange-50 text-orange-700", "chat"] as const
    : ["bg-indigo-50 text-indigo-700", "layers"] as const;
  return (
    <span className={`hidden size-13 shrink-0 items-center justify-center rounded-2xl sm:flex ${background}`}>
      <Icon name={icon} className="size-6" />
    </span>
  );
}

/** `columns` = in a list with room for it, each detail lines up with the ones above and below. */
export function JobInfo({ job, columns = false, locationFirst = false }: { job: Listing; columns?: boolean; locationFirst?: boolean }) {
  const location = <span className="flex items-center gap-1.5"><Icon name="pin" />{job.location}</span>;
  return (
    <div className={`flex flex-wrap gap-y-1.5 text-sm text-slate-600 ${columns ? "gap-x-8 md:grid md:grid-cols-[11rem_20rem_1fr]" : "gap-x-5"}`}>
      {locationFirst && location}
      <span className="flex items-center gap-1.5"><Icon name="team" />{job.team}</span>
      {!locationFirst && location}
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
