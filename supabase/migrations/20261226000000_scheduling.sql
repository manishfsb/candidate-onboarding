-- Phase 3: what the scheduler needs to remember about each interview.
alter table interviews
  add column candidate_timezone text,
  -- Every message about times, with what Claude understood: from, text, reading, model, is_mock, at.
  add column requests jsonb not null default '[]',
  -- Why a recruiter has to step in. Null = nobody is needed.
  add column attention text,
  add column attention_at timestamptz,
  add column rsvp_checked_at timestamptz;
