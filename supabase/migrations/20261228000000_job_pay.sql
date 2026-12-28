-- Create a job: pay as the job post says it, such as "$80,000 to $95,000 per year". Empty when the post gives no amount.
alter table jobs add column pay text;
