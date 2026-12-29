-- Create a job: which fields Claude filled in, and if a person kept, changed or removed them before publishing.
alter table jobs add column ai_fields jsonb;
