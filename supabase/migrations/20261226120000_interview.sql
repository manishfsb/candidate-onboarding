-- Phase 4: the interview guide, feedback that is settled by the interviewer, and the decision summary.
alter table interviews
  add column guide jsonb,
  add column decision_summary jsonb,
  -- The interviewer says the interview did not take place.
  add column not_held_at timestamptz,
  add column not_held_note text;

alter table feedback
  add column original_notes text,     -- what they wrote before editing it after the bias check
  add column kept_reason text,        -- why they kept wording that was flagged
  add column settled_at timestamptz;  -- nothing flagged, or the interviewer has answered the flags
create unique index one_feedback_per_interview on feedback (interview_id);

-- Work done once per interview, so a repeated or parallel run does not pay for it or send it twice.
create table interview_steps (
  interview_id uuid not null references interviews (id) on delete cascade,
  step text not null,
  tries int not null default 0,
  tried_at timestamptz,
  done_at timestamptz,
  error text,
  primary key (interview_id, step)
);
alter table interview_steps enable row level security;
