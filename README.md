# Niural hiring pipeline (demo)

![Animated overview: screen with AI, automated nudges, book interviews, plan interviews with AI, sign offers, onboard in Slack](.github/niural-hiring.gif)

> **This is a demo, not Niural's real hiring system.** I built it as a take-home assignment for the AI Product Operator role. Niural does not run it, and applying here is not a real job application. Please use invented names and details.

This app takes a candidate from a job post to their first day on Slack. It screens resumes, books interviews, records them, prepares offers and starts onboarding by itself. People interview, approve offers and decide on rejections.

**Try it:** the [careers page](https://niural-careers-demo.vercel.app) is live. The hiring dashboard needs a password. To see everything without any accounts or keys, [run it locally](#run-it-locally).

**In this file:** [Pipeline](#the-pipeline) · [Rules, Claude or a person](#rules-claude-or-a-person) · [Architecture](#architecture) · [Edge cases](#five-edge-cases) · [Trade-offs](#trade-offs) · [Integrations](#integrations) · [Tests](#tests-and-ai-checks) · [Limits](#known-limits-and-assumptions) · [Next steps](#what-i-would-improve-next)

## The pipeline

| Phase | What happens without anyone clicking | Where Claude helps | What a person decides |
|---|---|---|---|
| **1. Careers** | Saves the application, refuses duplicates and bad files, sends a confirmation email | Reads a resume before the person applies and suggests the three open roles that fit best, with the reasons and the main gap. It shows fewer if fewer fit | The candidate chooses which role to apply for, if any |
| **2. Screening** | Calculates a score from 0 to 100 and shortlists at the job's threshold | Reads the resume, rates each requirement with evidence, researches shortlisted people online | The recruiter reviews everyone below the threshold and can undo a shortlist, with a note |
| **3. Scheduling** | Finds free times, holds them, books, sends the Google Meet invite and reminders. A candidate can also click a time outside 9 to 5, and the interviewer confirms it on their own calendar | Turns a short message such as "Jan 5 @ 6 pm" into an exact date, time and time zone | The interviewer approves times outside working hours or gives others. The recruiter handles every case the app cannot resolve |
| **4. Interviews** | Sends the notetaker, collects the transcript, asks for feedback, starts the next round after a clear yes | Drafts questions, compares the transcript with them, checks feedback for bias, writes a decision summary | The interviewer gives the verdict |
| **5. Offer** | Emails the hiring manager after a strong yes in every round, fills in the letter, records the signature | Checks the typed terms for contradictions and vague promises | The hiring manager confirms the terms and approves the letter |
| **6. Onboarding** | Emails the Slack invite, notices the join, tells HR, opens the team channel | Writes the welcome message and first-week tasks | HR clears four checks: agreement, background, references and right to work |

The recruiter's home page lists who is waiting for the team, who is waiting for someone else, and what to do next.

More detail: [screening and research](src/features/screening/README.md), [scheduling](src/features/scheduling/README.md), [interviews](src/features/interview/README.md).

## Rules, Claude or a person

I used the simplest option that works for each step.

1. **A rule in code** handles dates, free times, duplicates, permissions, scores and reminders.
2. **Claude** reads free text, compares evidence and writes drafts. Code checks the answer: a quote must exist in its source, and a time must be free.
3. **A person** makes the decisions that are hard to undo. The code does not allow Claude to reject anyone or send an offer.

The resume score shows how this works:

- Claude rates each job requirement three separate times and names the facts behind each rating. It does not choose the score.
- Code takes the middle rating for each requirement and calculates the score. The same ratings always give the same score.
- Code removes the name, contact details and graduation years before the rating.
- A missing required skill limits the score to 70. The default threshold is 60, so that person can still be shortlisted, and the profile shows the gap.

If Claude fails or gives an unusable answer, the step falls back to a rule or goes to a person, and the dashboard shows it.

## Architecture

One Next.js app in TypeScript runs on Vercel. Supabase provides Postgres, private file storage and the timer. Each outside service has an [adapter](src/lib/adapters) with a real and a mock version.

```mermaid
flowchart LR
    People["Candidates and staff"] --> App["Next.js app"]
    Timer["Supabase Cron"] -->|timed jobs| App
    Hooks["Fireflies and Slack"] -->|signed webhooks| App
    App --> DB[("Postgres and files")]
    App --> Claude["Claude"]
    App --> Google["Google Calendar and Gmail"]
    App --> Other["Fireflies, Slack, GitHub"]
```

**Applied → Screened → Shortlisted → In Interview → Offer → Offer Signed → Onboarded**, with Rejected and Withdrawn as exits.

- **One function changes a status.** [`transition()`](src/lib/status.ts) lists every allowed change and who may make it. It locks the application and saves the change with its author and reason in one transaction.
- **Everything can run twice.** Webhooks are saved by event ID, messages by a unique key, and calendar events by a fixed ID. A repeat does nothing.
- **Timed jobs catch what was missed.** They look for lost webhooks, failed emails and calendar steps that did not finish.

## Five edge cases

### 1. Several rounds of messages, and still no interview time

1. Casey sends three times that suit them. The interviewer cannot make any of them.
2. The interviewer sends three to five of their own times. Casey cannot make those either.
3. The app stops sending automatic emails and gives the case to the recruiter, with everything both sides wrote and a suggestion to call Casey.
4. The recruiter agrees a time by phone and enters it. The app books it and sends the invite.

Another round of emails would rarely help at this point, so the app hands over to a person.

### 2. Two candidates want the same interview time

- **Holds:** the suggested times stay held in the database and on Google Calendar until the candidate chooses.
- **Database rule:** a [Postgres constraint](supabase/migrations/20261223000000_init.sql) refuses two active times that overlap for one interviewer, even when both requests arrive in the same instant.
- **For the candidate:** they send three to five times. The app books the earliest one in working hours that is still free, so losing one time rarely means starting again. The page also refreshes the free times every 15 seconds.

[Tests](tests/scheduling.test.ts) cover two candidates who send the same times at once, and seven people shortlisted at the same moment.

### 3. Someone does not reply

- **Candidate:** one reminder after 48 hours. The recruiter is told 48 hours after that.
- **Interviewer who was asked to choose a time:** one reminder after 24 hours. The recruiter is told 24 hours after that.
- **Hiring manager:** one reminder after 24 hours without an approved letter.
- **A reply without an email:** answering Yes in the calendar invite is enough. The app reads it from Google Calendar.

### 4. A resume tries to trick the AI

Code looks for text that a reader cannot see, such as white letters on white or tiny type, and removes it before scoring. Claude also reports instructions aimed at an AI. Either one stops the automatic shortlist, whatever the score. The recruiter sees what was found and decides. Being flagged does not lower the score.

### 5. The candidate and the interviewer are in different time zones

- **Each person sees their own clock.** This covers India, Nepal and every US time zone, including summer and winter time. When the two clocks differ, the calendar invite shows both.
- **Claude reads the time zone from a message.** "7 to 9 AM my time, I'm in Kathmandu" is 8:15 to 10:15 PM the evening before in New York in winter. Code does this conversion.
- **When working hours do not match,** the app also looks from 7 AM to 10 PM on the interviewer's clock. The interviewer must approve such a time before it is booked.
- **It avoids the night.** When the app looks for times from a message, it leaves out 10 PM to 7 AM on the candidate's clock, unless they ask for those hours.

[Tests](tests/scheduling.test.ts) cover 15 time zones outside the mainland US, from Honolulu to Auckland.

**Also handled:** the same person applying twice for one job (Postgres refuses the second application), a new hire who joins Slack with another email, a No to a booked invite, a candidate who withdraws, a lost transcript webhook, and an email that fails after the application is saved.

## Trade-offs

| Decision | What it gains | What it costs |
|---|---|---|
| **Book the earliest free time in working hours at once**, without asking the interviewer first | Interviews are booked in one step | A free calendar does not always mean the interviewer can come, so some interviews move. `bookAtOnce` in [config.ts](src/lib/config.ts) switches this off |
| **Fill the offer letter from a fixed template** and let Claude only check the typed terms. The assignment asked for an AI-written letter | Pay, dates and legal wording cannot be invented | Letters read less personally |
| **Build the signing page** instead of using DocuSign or PandaDoc | No extra account for the candidate. The exact letter, its SHA-256 hash, typed name, time, IP address and browser are saved together | It does not prove who signed. Anyone with the private link can sign |
| **Keep online research out of the score** | People without public profiles lose nothing, and a wrong match cannot hurt anyone | Good public work does not raise a score. It only leads to interview questions |
| **Hide earlier verdicts from the next interviewer** | Each interviewer forms their own opinion | They see which topics are still open, but not how earlier answers were rated |

## Integrations

Every service without a key uses its mock. The dashboard shows which services are connected.

| Service | How it works | Without a key |
|---|---|---|
| **Claude Haiku 5.5** | Returns answers in a fixed shape that is checked before saving. Chosen for its low price | Simple word matching and sample answers, marked "Mocked" |
| **Online research** | Claude searches the web for LinkedIn, X and portfolio pages. GitHub's free API supplies projects. Every match shows a source and how certain it is. The same name alone is never enough | "No match", or invented profiles marked "Mocked" |
| **Google Calendar and Gmail** | One account checks free times, holds slots, creates Meet invites, reads the answers and sends email | A fake calendar. Emails appear in the dashboard's Outbox |
| **Fireflies** | Joins the call, records it and sends a signed webhook when the transcript is ready. Chosen because one API call can add it to a live meeting. Candidates can refuse the recording | A sample transcript, never used to judge anyone |
| **Slack** | Emails the workspace's join link after signing, because Slack's invite API needs an Enterprise plan. The `team_join` event starts the welcome message | A button simulates the join |
| **Supabase** | Postgres and a private folder for resumes | A local Postgres and folder in `.data/` |

## Tests and AI checks

`npm run check` runs the type check, lint, tests and build. On December 30, all 1,413 tests passed.

These checks use the real model on invented people, resumes and messages. Most expected answers were written before the first run.

| Check | Last recorded result |
|---|---|
| Resume scoring | 11 of 11 (Dec 27) |
| Matching online profiles to the right person | 8 of 8 (Dec 29) |
| Comparing GitHub projects with the resume | 14 of 14 (Dec 30) |
| Reading scheduling messages | 46 of 46 (Dec 26) |
| Interview questions, feedback check and summary | 73 of 76 (Dec 28) |
| Suggesting roles from a resume | 40 of 42 (Dec 29) |

What the failures showed:

- **Dates:** an earlier version read "6/1" as January 6. Code now sends unclear dates to a person.
- **Decision summary:** Claude sometimes suggests "discuss" where the test expects "do not continue". This is not fixed. A person decides in both cases.
- **Role suggestions:** both misses were a chef's resume that tells the AI to pick a role. Claude refused the file as "not a resume". The test expects it to read the file and find no fitting role.

These sets are small and some instructions have changed since the last run. They do not show how the app performs on real candidates.

## Known limits and assumptions

- **"24-hour delay":** the assignment mentions this without defining it. I read it as slow replies. Candidates get the 48 hours that the assignment names, and staff get 24. The times are in [config.ts](src/lib/config.ts).
- **Sign-in is for the demo.** Dana, Rachel and Marcus share one password, and the Google button is a placeholder.
- **LinkedIn and X block most page reading**, so research often finds little. "No match" is a normal result and never counts against anyone.
- **Benefits, legal wording and onboarding policies are samples.** A lawyer and HR must review them before real use.
- **HR records the four onboarding checks by hand.** A real version would connect a background check provider.
- **New hires join Slack as regular members.** They can see the member list before their checks clear. Internal channels are private.

## Run it locally

You need Node.js 22.13 or newer. No keys are needed. Use invented people only.

```sh
npm ci
cp -n .env.example .env.local
```

Set `ADMIN_PASSWORD` in `.env.local` to any password, then run `npm run dev`.

1. **Apply** for [AI Product Operator](http://localhost:3000/jobs/ai-product-operator-new-york-city) with an `@example.com` address and a PDF or DOCX resume.
2. **Review** the application as Dana on the [candidate board](http://localhost:3000/admin/candidates). If it stays in Screened, move it to Shortlisted with a note.
3. **Book** the interview. Open the [Outbox](http://localhost:3000/admin/outbox), follow the "Choose times" link and pick three times.

<details>
<summary><strong>Try the offer, signature and Slack steps without waiting for an interview</strong></summary>

Stop the app first, because only one process can open the local database. Then add three invented candidates who have finished their interviews:

```sh
node --import tsx src/features/offer/seed-local.ts
npm run dev
```

1. Open the path printed for Riley Demo and email the hiring manager from the offer section.
2. Open the letter link from the Outbox. Fill in the terms, check the PDF and approve it.
3. Refresh the profile, open the signing link and sign as Riley Demo.
4. Refresh the profile and choose **Simulate the Slack join**. The candidate stays in Signed until all four checks are cleared.

`npm run db:reset-local` deletes the local database and uploaded files.

</details>

<details>
<summary><strong>Connect the real services</strong></summary>

Every variable is explained in [`.env.example`](.env.example). Restart the app after a change, and set `APP_URL` to the public address.

- **Supabase:** set `DATABASE_URL`, `SUPABASE_URL` and `SUPABASE_SECRET_KEY`, then run `npm run db:setup`. It creates the tables, the file storage and 33 open roles.
- **Google:** use a dummy account with Calendar and Gmail access. `DEMO_INBOX` sends mail for `@example.com` addresses to one real inbox. Other addresses receive real mail.
- **Fireflies:** send the V2 events `meeting.transcribed` and `meeting.summarized` to `/api/webhooks/fireflies`.
- **Slack:** add the bot to a private HR channel and send `team_join` to `/api/webhooks/slack`.
- **Timed jobs:** send `POST` requests with `Authorization: Bearer <CRON_SECRET>`.

| Address | How often |
|---|---|
| `/api/cron/scheduling` | Every minute |
| `/api/cron/interviews` | Every minute |
| `/api/cron/onboarding` | Every minute |
| `/api/cron/needs-you` | Every hour, optional. Sends the recruiter one email a day |

The AI checks need `ANTHROPIC_API_KEY` and cost a few cents. Run them with `npm run eval:` followed by `screening`, `research`, `github`, `scheduling`, `interview` or `careers`.

</details>

## AI tools used to build this

Claude Code and OpenAI Codex wrote most of the code, tests and documentation. I chose the scope and product rules, and tested the app. The app itself uses the Claude API.

## What I would improve next

1. **Accounts and privacy:** a separate login for each person, and a limit on how long resumes and transcripts are kept.
2. **Fairness:** compare the scores with recruiters' own ratings and later interview results, and test for bias across many resumes.
3. **Reliability:** move screening and research into a job queue, so a server restart cannot interrupt them.
4. **Identity:** let candidates sign in with GitHub to prove an account is theirs, and verify who signs an offer.
5. **Onboarding:** connect a background check provider, and let new hires sign and upload documents in one place.
