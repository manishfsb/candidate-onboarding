-- 75 was too strict on real job posts: it missed 8 of 9 good test resumes, and 60 missed none.
-- Jobs where a person chose another number keep it.
alter table jobs alter column shortlist_threshold set default 60;
update jobs set shortlist_threshold = 60 where shortlist_threshold = 75;
