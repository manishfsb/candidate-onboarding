-- What a candidate chose to show us on their interview page: links and a short note. Null when they added nothing,
-- which is normal and never shown as something missing.
alter table applications add column shared_work jsonb;
