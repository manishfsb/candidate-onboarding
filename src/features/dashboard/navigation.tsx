"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { signOut } from "@/features/signin/actions";
import type { Role } from "./candidates";
import { Icon, JobIcon } from "./icons";
import styles from "./navigation.module.css";

const VISIBLE_JOB_COUNT = 4;

const pages = [
  ["/admin", "home", "Home"],
  ["/admin/events", "calendar", "Events"],
  ["/admin/jobs/new", "create", "Create job"],
  ["/admin/insights", "chart", "Insights"],
  ["/admin/settings", "settings", "Settings"],
] as const;

export function AdminNavigation({ roles, user }: { roles: Role[]; user: string }) {
  const path = usePathname();
  const roleId = useSearchParams().get("role");
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const [looking, setLooking] = useState(false);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const search = query.trim().toLowerCase();
  const canToggle = !search && roles.length > VISIBLE_JOB_COUNT;
  const toggleLabel = showAll ? "Show less" : "Show more";
  const visibleJobs = search
    ? roles.filter(j => [j.title, j.team, j.location].join(" ").toLowerCase().includes(search))
    : showAll ? roles : roles.slice(0, VISIBLE_JOB_COUNT);
  const active = (id: string | null) => path === "/admin/candidates" && roleId === id ? "page" : undefined;
  const close = () => setOpen(false);

  return (
    <div className={styles.rail} data-open={open} data-folded={collapsed} onKeyDown={e => { if (e.key === "Escape") close(); }}>
      <div className={styles.mobileBar}>
        <button aria-label="Open navigation" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="menu" /></button>
        <strong>{user}</strong>
      </div>
      {open && <button className={styles.overlay} aria-label="Dismiss navigation" onClick={close} />}
      <aside>
        <div className={styles.account}>
          <span><Icon name="user" size={21} /></span><strong>{user}</strong>
          <button className={styles.desktop} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed(!collapsed)}><Icon name="sidebar" /></button>
          <button className={styles.mobile} aria-label="Close navigation" onClick={close}><Icon name="x"/></button>
        </div>
        <nav aria-label="Workspace">
          {pages.map(([href, name, label]) => <Link key={href} href={href} onClick={close} title={label}
            aria-label={label} aria-current={path === href ? "page" : undefined}>
            <Icon name={name}/><span>{label}</span>
          </Link>)}
          {/* The public site has no way back to here, so it opens in its own tab. */}
          <a href="/careers" target="_blank" rel="noreferrer" onClick={close} title="Careers page (opens in a new tab)"
            aria-label="Careers page (opens in a new tab)">
            <Icon name="globe"/><span>Careers page</span><i className={styles.away}><Icon name="external" size={14}/></i>
          </a>
        </nav>
        <div className={styles.jobHeading}>
          <h2>Your jobs</h2>
          <button className={styles.searchButton} aria-label="Search your jobs" aria-expanded={looking} onClick={() => {
            setCollapsed(false); setLooking(!looking || collapsed); setQuery("");
          }}><Icon name="search" size={17}/></button>
        </div>
        {looking && <input className={styles.find} aria-label="Find a job" placeholder="Find a job" type="search"
          autoFocus value={query} onChange={e => setQuery(e.target.value)}/>}
        <nav aria-label="Your jobs" id="your-jobs" className={styles.jobList}>
          {!search && <Link href="/admin/candidates" aria-current={active(null)} aria-label="All candidates" title="All candidates" onClick={close}>
            <Icon name="users"/><span>All candidates</span>
          </Link>}
          {visibleJobs.map(job => <Link key={job.id} href={`/admin/candidates?role=${job.id}`} prefetch={false}
            title={`${job.title} · ${job.location} · ${job.status}`} aria-label={`${job.title} · ${job.location}`}
            aria-current={active(job.id)} onClick={() => { setQuery(""); setLooking(false); close(); }}>
            <JobIcon team={job.team} /><span>{job.title}{job.repeated && <small>{job.location}</small>}</span>
            {job.applications > 0 && <b>{job.applications}</b>}
          </Link>)}
          {!visibleJobs.length && <p>{search ? "No matching jobs" : "No jobs yet"}</p>}
        </nav>
        {canToggle && <button type="button" className={styles.jobToggle} aria-controls="your-jobs"
          aria-expanded={showAll} aria-label={toggleLabel} onClick={() => setShowAll(!showAll)}>
          <span>{toggleLabel}</span><Icon name="down" size={14}/>
        </button>}
        <form action={signOut} className={styles.logOut}>
          <button title="Log out" aria-label="Log out"><Icon name="logout"/><span>Log out</span></button>
        </form>
      </aside>
    </div>
  );
}
