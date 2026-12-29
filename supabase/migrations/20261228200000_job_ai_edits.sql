-- Create a job: what the recruiter changed in the fields that Claude filled in. Null when Claude filled in nothing.
alter table jobs add column ai_edits text[];
