-- Who runs each interview round of a job. A round without a row uses jobs.interviewer_id.
create table job_interviewers (
  job_id uuid not null references jobs (id) on delete cascade,
  round int not null check (round >= 1),
  position int not null default 1 check (position >= 1), -- 1 leads the round
  interviewer_id uuid not null references interviewers (id),
  primary key (job_id, round, position),
  unique (job_id, round, interviewer_id)
);
alter table job_interviewers enable row level security;
