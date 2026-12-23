-- Schema for the whole pipeline. Every phase reads and writes these tables.

create extension if not exists btree_gist;

-- Hiring -------------------------------------------------------------------

create table interviewers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null unique check (email = lower(email)),
  timezone text not null default 'America/New_York',
  calendar_id text, -- null = use GOOGLE_CALENDAR_ID
  created_at timestamptz not null default now()
);

create table jobs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  team text not null,
  location text not null,
  experience_level text not null,
  summary text not null,
  responsibilities text[] not null,
  requirements text[] not null,
  status text not null default 'open' check (status in ('open', 'paused', 'closed')),
  shortlist_threshold int not null default 75 check (shortlist_threshold between 0 and 100),
  interview_rounds int not null default 1 check (interview_rounds >= 1),
  interviewer_id uuid not null references interviewers (id),
  created_at timestamptz not null default now()
);

create table candidates (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null unique check (email = lower(email)),
  created_at timestamptz not null default now()
);

create table applications (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates (id),
  job_id uuid not null references jobs (id),
  status text not null default 'applied' check (status in (
    'applied', 'screened', 'shortlisted', 'in_interview',
    'offer', 'offer_signed', 'onboarded', 'rejected')),
  linkedin_url text not null,
  portfolio_url text,
  resume_path text not null,
  resume_filename text not null,
  resume_mime text not null,
  screening_state text not null default 'pending'
    check (screening_state in ('pending', 'running', 'done', 'failed')),
  screening_started_at timestamptz,
  screening_error text,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Stops duplicate applications, even when two arrive at once.
  constraint one_application_per_role unique (candidate_id, job_id)
);
create index applications_status_idx on applications (status, submitted_at desc);

create table status_history (
  id bigint generated always as identity primary key,
  application_id uuid not null references applications (id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_type text not null check (actor_type in ('human', 'ai', 'system', 'candidate')),
  actor_name text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index status_history_application_idx on status_history (application_id, id);

-- AI results ---------------------------------------------------------------
-- A rerun adds a row, so earlier results stay visible. Read the newest.

create table screenings (
  id bigint generated always as identity primary key,
  application_id uuid not null references applications (id) on delete cascade,
  score int not null check (score between 0 and 100),
  threshold int not null,
  result jsonb not null,
  model text not null,
  is_mock boolean not null default false,
  created_at timestamptz not null default now()
);
create index screenings_application_idx on screenings (application_id, id desc);

create table research_profiles (
  id bigint generated always as identity primary key,
  application_id uuid not null references applications (id) on delete cascade,
  result jsonb not null,
  model text not null,
  is_mock boolean not null default false,
  created_at timestamptz not null default now()
);
create index research_application_idx on research_profiles (application_id, id desc);

-- Scheduling ---------------------------------------------------------------

create table interviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications (id) on delete cascade,
  interviewer_id uuid not null references interviewers (id),
  round int not null default 1,
  status text not null default 'awaiting_candidate' check (status in (
    'awaiting_candidate', 'awaiting_interviewer', 'confirmed', 'completed', 'cancelled')),
  candidate_token text not null unique,   -- link for choosing a time
  interviewer_token text not null unique, -- link for approving a new time
  candidate_request text,                 -- "different time" note
  offered_at timestamptz,
  nudge_sent_at timestamptz,
  flagged_at timestamptz,                 -- recruiter told that the nudge was ignored
  calendar_event_id text,
  meet_link text,
  candidate_rsvp text not null default 'needs_action'
    check (candidate_rsvp in ('needs_action', 'accepted', 'declined', 'tentative')),
  notetaker_requested_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, interviewer_id)
);
create unique index one_active_interview_per_round
  on interviews (application_id, round) where (status <> 'cancelled');

create table interview_slots (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null,
  interviewer_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'held'
    check (status in ('held', 'awaiting_interviewer', 'confirmed', 'released')),
  hold_event_id text, -- tentative event on the interviewer's calendar
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  -- The slot's interviewer must be the interview's interviewer.
  foreign key (interview_id, interviewer_id)
    references interviews (id, interviewer_id) on delete cascade,
  -- Double-booking protection. Two active slots for one interviewer can never overlap.
  constraint no_overlapping_slots exclude using gist (
    interviewer_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status in ('held', 'awaiting_interviewer', 'confirmed'))
);
create unique index one_confirmed_slot_per_interview
  on interview_slots (interview_id) where (status = 'confirmed');

-- Interview ----------------------------------------------------------------

create table transcripts (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null unique references interviews (id) on delete cascade,
  external_id text unique,
  source text not null,
  content text not null,
  summary text not null,
  analysis jsonb,
  is_mock boolean not null default false,
  created_at timestamptz not null default now()
);

create table feedback (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null references interviews (id) on delete cascade,
  author text not null,
  recommendation text not null check (recommendation in ('hire', 'no_hire', 'unsure')),
  notes text not null,
  bias_check jsonb,
  created_at timestamptz not null default now()
);

-- Offer and onboarding -----------------------------------------------------

create table offers (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'sent', 'signed', 'withdrawn')),
  terms jsonb not null,
  letter_text text,
  letter_hash text, -- SHA-256 of letter_text, fixed when sent
  sign_token text not null unique,
  reviewed_by text,
  reviewed_at timestamptz,
  sent_at timestamptz,
  signed_at timestamptz,
  signature_name text,
  signer_ip text,
  signer_user_agent text,
  created_at timestamptz not null default now(),
  -- An offer cannot be sent before a person has reviewed it.
  check (status not in ('sent', 'signed') or
    (letter_text is not null and letter_hash is not null and reviewed_by is not null and sent_at is not null)),
  check (status <> 'signed' or
    (signed_at is not null and signature_name is not null and signer_ip is not null))
);
create unique index one_active_offer on offers (application_id) where (status <> 'withdrawn');

-- A sent letter's text and terms are frozen. A signed offer cannot change at all.
create function protect_offer() returns trigger language plpgsql as $$
begin
  if old.status = 'signed' then
    raise exception 'A signed offer cannot be changed';
  end if;
  if old.status = 'sent' and (
    new.letter_text is distinct from old.letter_text or
    new.letter_hash is distinct from old.letter_hash or
    new.terms is distinct from old.terms or
    new.status = 'draft') then
    raise exception 'A sent offer cannot be edited. Withdraw it and create a new one';
  end if;
  return new;
end $$;
create trigger protect_offer before update on offers
  for each row execute function protect_offer();

create table onboarding (
  application_id uuid primary key references applications (id) on delete cascade,
  invite_sent_at timestamptz,
  slack_user_id text unique,
  joined_at timestamptz,
  welcome_message text,
  welcome_sent_at timestamptz,
  hr_notified_at timestamptz,
  problem text, -- shown to HR, e.g. an unmatched Slack email
  created_at timestamptz not null default now()
);

-- Reliability --------------------------------------------------------------

-- Every outgoing email and Slack message. The key stops the same message being sent twice.
create table messages (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text not null unique,
  channel text not null check (channel in ('email', 'slack')),
  recipient text not null,
  subject text,
  body text not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  error text,
  is_mock boolean not null default false,
  application_id uuid references applications (id) on delete cascade,
  created_at timestamptz not null default now(),
  attempted_at timestamptz not null default now(),
  sent_at timestamptz
);

-- Every incoming webhook. The primary key stops the same event being processed twice.
create table webhook_events (
  provider text not null,
  event_id text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  attempted_at timestamptz not null default now(),
  processed_at timestamptz,
  error text,
  primary key (provider, event_id)
);

-- Supabase exposes the public schema through a web API. Row-level security with no
-- policies closes that door. The server connects as the table owner and is unaffected.
alter table interviewers enable row level security;
alter table jobs enable row level security;
alter table candidates enable row level security;
alter table applications enable row level security;
alter table status_history enable row level security;
alter table screenings enable row level security;
alter table research_profiles enable row level security;
alter table interviews enable row level security;
alter table interview_slots enable row level security;
alter table transcripts enable row level security;
alter table feedback enable row level security;
alter table offers enable row level security;
alter table onboarding enable row level security;
alter table messages enable row level security;
alter table webhook_events enable row level security;
