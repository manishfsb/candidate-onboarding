-- Earlier applications did not ask this question. Leave them unanswered.
alter table applications add column requires_sponsorship boolean;
