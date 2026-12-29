# Interview and feedback

From a booked interview to a page that helps a hiring manager decide.

| Step | Done by | A person decides |
|---|---|---|
| Interview plan: 4 to 6 topics with questions about resume gaps, differences found online and points left open earlier. Each round has its own purpose: the recruiter screen covers motivation, behavior and experience, the second interview product design and skills, the last one engineering rigor. Later rounds build on what was asked and answered before, from the transcript | Claude. Code drops personal questions and anything not tied to a listed point | Interviewer changes, removes and adds topics until the interview starts, and can reuse their own for everyone in the job. Questions drafted from earlier interviews stay with that candidate |
| Plan drafted as soon as an interview is being arranged, and shown on the profile before a time is chosen. It waits up to 15 minutes for online research that is still running | Rule | - |
| Plan emailed 24 hours ahead, one reminder after 24 hours without feedback | Rule | - |
| Feedback requested the moment Claude has read the transcript, also when the call ended early or late. The email says how far each planned topic was discussed. Without a transcript, a plain request goes out 45 minutes after the planned end, or at once when nothing is recorded | Rule, with Claude's reading of the transcript | - |
| Fireflies joins the Google Meet call and records it | Rule, on a timer | Candidate can refuse with one click |
| Transcript and summary saved with the interview | Fireflies webhook, or a search for the meeting every 2 minutes when the webhook is lost | - |
| Transcript compared with the planned topics only: enough evidence, some, asked but not shown, or not asked | Claude. Code checks that every quote is real, that the candidate said it, and that the question was asked | - |
| Review: takeaways, stars per topic, and a five-step answer on whether to continue | - | Interviewer |
| Review checked for personal remarks, vague judgements and claims the transcript contradicts | Claude, backed by a word list | Interviewer edits or keeps each passage. Edits are checked again |
| Decision summary, grouped by the stage that showed each point. It knows which interviews are still planned, and never suggests an offer before the last one | Rules find plain disagreements, Claude writes the rest and must cite sources | Hiring manager |
| Next round started after a clear "Hire" that nothing contradicts | Rule | Recruiter, in every other case |
| Hiring manager emailed to confirm the offer, right after a strong yes in every round. That is the last interviewer, and the email goes out once. One reminder follows after a day | Rule | Hiring manager approves the letter. The recruiter can stop the link or ask someone else |
| One more interview after the last planned one | Claude suggests it. One button emails the last interviewer's free times, two weeks and then two more. No offer goes out while it is open | Recruiter |

## Choices

- **Fireflies** was chosen because one API call sends it into a live meeting and a signed webhook reports the transcript. The app asks for its bot 2 minutes before the start, because the bot took about 2 minutes to reach a call in a test. The interviewer opens the call early and lets it in. Three requests are allowed per 20 minutes.
- **The interviewer writes first.** Next to the form they see a neutral overview and how far each topic was discussed: enough to judge it, only touched on, or not at all. How well the answers support each topic appears only after their own opinion is saved.
- **The next interviewer never sees what an earlier one thought.** No stars, no written feedback, no yes or no, and Claude does not get them either when it drafts the next plan. Their page only lists what was not asked or is still open, taken from the transcript, without saying how well an answer went. The recruiter and the hiring manager still see every review on the profile.
- **Interviewers can read the resume.** "Candidate Screening" on their page opens it next to the AI resume screening, the background, the skills and the highlights. Their link opens only this candidate's file, and only while the interview is open.
- **A plan is drafted again** when the transcript of an earlier round changes, unless the interviewer edited it or was already emailed. The email waits for the new plan. After three failed tries the old one goes out, and its page says what it lacks.
- **"Not asked" never counts against a candidate.** An interview is short, so the transcript is held against the interviewer's plan and not against the whole job post.
- **A difference found online never counts against a candidate by itself.** It becomes a neutral interview question or an open question in the summary. The reasons are in `src/features/screening/README.md`.
- **Personal questions cannot be saved.** A word list refuses the obvious ones and Claude the reworded ones. There is no way around it.
- **An interview counts as finished** only when the interviewer sends feedback or a recruiter says so. A no-show is reported on the same page.
- **Without a Fireflies key** a sample transcript is shown and labelled. It is never used to judge feedback or in the summary. A recruiter can paste a real one.
- **If Claude fails**, a step is tried three times. The feedback check falls back to the word list, and plain disagreements are still shown.

## Setup

1. Set `FIREFLIES_API_KEY` and `FIREFLIES_WEBHOOK_SECRET`.
2. In Fireflies, add a V2 webhook to `<APP_URL>/api/webhooks/fireflies` with the same secret, for `meeting.transcribed` and `meeting.summarized`.
3. Call `POST /api/cron/interviews` every minute with `Authorization: Bearer <CRON_SECRET>`.

`npm run eval:interview` checks the five Claude steps against 38 invented cases. It costs a few cents.
