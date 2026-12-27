-- Phase 4: ratings per planned topic, and topics that interviewers reuse for a job.
alter table feedback
  add column ratings jsonb not null default '[]', -- [{ topic, stars }]
  add column strong boolean not null default false; -- "Strong yes" or "Strong no"

-- What an interviewer wants to ask every candidate in this round of a job.
create table interview_templates (
  job_id uuid not null references jobs (id) on delete cascade,
  round int not null,
  questions jsonb not null,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (job_id, round)
);
alter table interview_templates enable row level security;
