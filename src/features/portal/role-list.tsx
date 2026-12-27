"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon, JobInfo } from "./job-ui";
import type { Listing } from "./jobs";

function TeamIcon({ team }: { team: string }) {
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

function Filter({ label, value, options, onChange }: {
  label: string; value: string; options: string[]; onChange: (value: string) => void;
}) {
  return (
    <div className="relative min-w-0">
      <select aria-label={`Filter by ${label}`} value={value} onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full cursor-pointer appearance-none truncate rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-3 font-medium hover:border-slate-500 sm:text-sm">
        <option value="">All {label}s</option>
        {options.map((option) => <option key={option}>{option}</option>)}
      </select>
      <Icon name="down" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" />
    </div>
  );
}

export function RoleList({ jobs }: { jobs: (Listing & { locations: string[] })[] }) {
  const [team, setTeam] = useState("");
  const [location, setLocation] = useState("");
  const [search, setSearch] = useState("");
  const teams = [...new Set(jobs.map((job) => job.team))].sort();
  const locations = [...new Set(jobs.flatMap((job) => job.locations))].sort();
  const query = search.trim().toLowerCase();
  const roles = jobs.filter((job) =>
    (!team || job.team === team) && (!location || job.locations.includes(location)) &&
    `${job.title} ${job.team} ${job.location}`.toLowerCase().includes(query),
  );

  return (
    <section className="mt-8 sm:mt-10">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
          Open roles
          <span aria-live="polite" className="rounded-full bg-blue-50 px-2.5 py-1 text-sm font-semibold text-blue-800">
            {roles.length}
          </span>
        </h2>
        {jobs.length > 0 && (
          <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-[1fr_11rem_10rem] min-[900px]:w-auto">
            <label className="relative col-span-2 min-w-0 sm:col-span-1">
              <Icon name="search" className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500" />
              <input type="search" placeholder="Search roles" aria-label="Search roles" value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 py-2 pr-3 pl-9 sm:text-sm" />
            </label>
            <Filter label="team" value={team} onChange={setTeam} options={teams} />
            <Filter label="location" value={location} onChange={setLocation} options={locations} />
          </div>
        )}
      </div>
      {jobs.length > 0 && !roles.length && (
        <form action="/careers" method="get" className="py-6 text-slate-700">
          No roles match your search.{" "}
          <button type="submit" className="cursor-pointer text-blue-800 underline">Clear filters</button>
        </form>
      )}
      {!jobs.length && <p>There are no open roles right now. Please check back soon.</p>}
      <ul className="divide-y divide-slate-200 border-y border-slate-200">
        {roles.map((job) => (
          <li key={job.id}>
            <Link prefetch={false} href={`/jobs/${job.slug}`} className="group flex items-center gap-4 py-5 sm:gap-5 sm:py-6">
              <TeamIcon team={job.team} />
              <div>
                <h3 className="mb-2 text-lg font-semibold tracking-tight group-hover:text-blue-700 sm:text-xl">{job.title}</h3>
                <JobInfo job={job} />
              </div>
              <span className="ml-auto flex shrink-0 items-center gap-2 text-sm font-semibold text-blue-700">
                <span className="hidden sm:inline">View role</span>
                <Icon name="arrow" className="size-5 motion-safe:transition-transform group-hover:translate-x-1" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
