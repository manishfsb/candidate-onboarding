alter table transcripts
  -- What Fireflies sent, kept word for word when a corrected copy takes its place. Null when nothing was corrected.
  add column original text,
  -- What was corrected and how, in one or two sentences for the people who read the transcript.
  add column original_note text;
