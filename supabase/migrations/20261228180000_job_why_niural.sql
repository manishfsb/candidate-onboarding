-- Create a job: the "Why Niural" text of this role. Empty when the post has none. "About Niural" is the same for every job, so it is in the code.
alter table jobs add column why_niural text;
-- Which fields Claude filled in, and if a person kept, changed or removed them before publishing.
alter table jobs add column ai_fields jsonb;
