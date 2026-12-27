-- Phase 6: checks between signing and the first internal access.

-- One row each time a person records a result, so a changed answer keeps its history. The latest row counts.
-- A check without a row is open. Never store ID documents or reports here.
create table onboarding_check_results (
  id bigint generated always as identity primary key,
  application_id uuid not null references applications (id) on delete cascade,
  check_id text not null, -- see ONBOARDING_CHECKS in src/lib/status.ts
  result text not null check (result in ('open', 'cleared', 'failed')),
  note text,
  recorded_by text not null,
  recorded_at timestamptz not null default now()
);
create index onboarding_check_results_latest on onboarding_check_results (application_id, check_id, id desc);
alter table onboarding_check_results enable row level security;

alter table onboarding
  add column page_token text unique,   -- the new hire's private onboarding page
  add column invited_email text,       -- where the invite went, to recognize them when they join
  add column manager_note text,        -- a greeting the manager wrote themselves
  add column first_tasks jsonb,        -- drafted by Claude from the job's responsibilities
  add column team_channel_id text,
  add column team_added_at timestamptz; -- set only after every check has cleared
