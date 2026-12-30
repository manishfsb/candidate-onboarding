# Candidate Onboarding

An AI-assisted hiring pipeline, from job listing to the new hire's first day on Slack.

## Run it

Needs Node 22 or newer. No service keys are required: any service without a key runs as a mock, and the dashboard says which.

1. Copy `.env.example` to `.env.local` and set `ADMIN_PASSWORD` to a password of your choice.
2. Start the app:

```bash
npm install
npm run dev
```

There are two separate areas:

- **Hiring dashboard:** http://localhost:3000. Choose who to be and enter your `ADMIN_PASSWORD`. It stays closed until that is set. Dana, the admin and recruiter, opens the full dashboard. Rachel, the technical interviewer, and Marcus, the hiring manager, open a page with only their own interviews: what waits for them, what is booked with suggested questions, and what is done. This is a demo sign-in: everyone shares one password, so it does not prove who someone is. A sign-in lasts 12 hours, or 30 days with "Remember me". Changing the password signs everyone out. The Google button is a placeholder and says so when clicked.
- **Careers pages:** http://localhost:3000/careers. Open to everyone, with no links to the dashboard. The live site also has an address for applicants only, https://niural-careers-demo.vercel.app, where the dashboard and sign-in pages lead back to the careers page.

Useful to know:

- Add keys to `.env.local` to turn on real services. Restart the app after changing it.
- With `DATABASE_URL` set, run `npm run db:setup` to create the tables, the resume storage and 33 open roles. Repeat runs add only missing roles and keep your edits.
- `npm run db:reset-local` deletes the local database. Stop the app first.
- `npm run check` runs the type check, lint, tests and build.

## Creating a job

The recruiter pastes a job description or fills in the form, looks at the careers page as it will be, and publishes from there. Nothing is saved or public before that.

| Step | Done by | Person decides |
|---|---|---|
| Sort a pasted text into the fields | Claude points at lines, code copies them word for word | The recruiter fills the gaps, which are marked |
| Find a job that is already open | Rule: same title and place | The recruiter can publish a second opening |
| Start with three interviews: recruiter, product, engineering | Rule | The recruiter can change people and rounds |
| Add "About Niural" | Rule: the same text on every job | - |
| Write "Why Niural" for the role | Claude writes it from the job, code checks numbers and promises. A pasted one is kept | The recruiter edits it on the preview |
| Publish | - | The recruiter, on the preview |

If Claude fails twice, a standard "Why Niural" is used and marked. Reloading the page loses a draft that is not published.

- Run `npm test -- tests/job-text.test.ts tests/why-niural.test.ts` for the rules and the fallback.
- Run `npm run eval:jobs` and `npm run eval:why` to check Claude's answers. They need a key and cost a few cents.

## Interview scheduling

The candidate chooses 3 to 5 times from the interviewer's free calendar. The app books the earliest one that is still free and sends a Google Calendar invite with the Meet link to both. The interviewer also gets an email, because Google sends none about an event on their own calendar. If they cannot make it, they answer No or open the link in that email and send 3 to 5 of their own times, and the candidate's choice is booked at once. If that fails too, a recruiter is told to call.

**Why three times and not one.** Another candidate can take a time while the page is open. The page reads the calendar again every 15 seconds, and when a time is taken in between, the app books the next one on the list. The candidate only has to choose again when all of them are gone. The cost of booking at once is that a free calendar does not always mean that someone can make it, so the interviewer sometimes has to move an interview. With `bookAtOnce: false` in `src/lib/config.ts`, the interviewer confirms one of the times first. How two candidates are kept from getting the same time, and the known limits, are in [src/features/scheduling/README.md](src/features/scheduling/README.md).

## Offers and signatures

After a strong yes in every interview round, the app emails the hiring manager, who held the last interview, a private link to the letter. An icon on the board shows that it waits for them. If they have not approved the letter after a day, the app reminds them once by email. The profile shows with icons when the email and the reminder went out, and how long the link still works. After any other result, the recruiter decides and sends the link from the candidate's profile. The manager needs no login. The letter has its changeable parts as fields, and they start from the job post: the title, the place, equity if the post offers it, and the highest pay in the range. On-target earnings include commission, so a person enters the base pay for those roles. The manager fills in the letter itself, sees the finished PDF and approves it, which emails the candidate. The recruiter can send the email to someone else, or to themselves, from the profile. The link works for 14 days, for one candidate. The recruiter can turn it off until the offer is sent. Asking someone else or withdrawing the offer also ends it.

Every letter uses one template with the logo, compensation, benefits, employment and condition sections. US letters have at-will and Form I-9 wording. Letters for other countries refer to local labor law. Code fills in the template and checks the exact text again before sending. Claude checks what the manager typed for contradictions, vague promises and notes that a candidate should not see. It quotes each problem, and the approver must explain why a flagged term is fine. The history records that reason. The benefits, equity and legal wording are samples and need a lawyer's review before real use. The candidate signs inside the letter: they type their name on the signature line, the date fills in, and they check a box to accept. The signed PDF shows all three. The candidate gets it by email as an attachment and can download it from the page. The letter opens as a PDF with numbered pages for the manager, the recruiter and the candidate. The server creates it from the saved text each time, so the text and its fingerprint remain the record. Phones, and names in alphabets that the PDF fonts do not cover, get the text version. Codex and Claude helped implement and test this phase.

The custom signing page keeps the letter, approval and signature in one database transaction history without requiring another account or a signing vendor. The emailed link is private. Anyone with it can read the letter and type the displayed name. This demonstrates consent and record integrity with mock people, without independent identity verification. Keep the admin outbox and request logs private. Set `APP_URL` to the public origin and use HTTPS when deployed.

Sending freezes the text, terms and SHA-256 hash. The page verifies the hash again before recording the typed name, consent, UTC time, IP and browser, then shows a printable receipt. Vercel supplies the client address. For local development Next supplies the forwarded address. Other hosts need a trusted proxy that overwrites that header. Signing closes at the earlier of 14 days or the end of the start date in UTC. Withdrawal disables the link immediately. The signed page remains accessible until the 14-day expiry. Signing updates the dashboard, alerts the reporting manager by email, and emails the candidate the signed PDF, so they keep a copy after the link closes. That PDF shows the signature, time, IP address and hash. The IP address and hash are a record in case a signature is disputed, so only the candidate's PDF and the recruiter's page and PDF show them. The email text and the hiring manager's copy do not. Failed messages can be retried from the profile, and a retry sends only the one that failed.

### Try locally

With the server stopped, run `node --import tsx src/features/offer/seed-local.ts` to add three mock candidates with completed interviews and feedback to local Postgres: one job with a pay range, one with commission and one in Nepal. This substitutes for scheduling and interviewing during testing. Use one of the profile paths it prints. To keep mail in the outbox and avoid remote data while using the configured admin password, run

```sh
DATABASE_URL= SUPABASE_URL= SUPABASE_SECRET_KEY= GOOGLE_CLIENT_ID= GOOGLE_CLIENT_SECRET= GOOGLE_REFRESH_TOKEN= DEMO_INBOX= APP_URL=http://localhost:3003 npm run dev -- --port 3003
```

Open the mock signing link on the profile. With Google credentials enabled the shared adapter sends via Gmail. Without an Anthropic key, the letter is the same and a warning asks for a manual check of the typed terms. These fallbacks allow testing without contacting anyone.

- Run `npm test -- tests/offer.test.ts` for isolated database tests.
- Run `node --import tsx --env-file-if-exists=.env.local src/features/offer/eval.ts` for six rule checks and, with a key, eleven checks of typed terms on made-up data, including hostile text.

## Onboarding on Slack

Signing the offer emails the new hire a link to join Slack. When they join, a bot sends them a welcome message with a link to a private onboarding page, and HR is told in a private channel. Joining does not make someone onboarded: a signed hire can still fail a check.

| Step | Done by | Person decides |
|---|---|---|
| Send the Slack invite after signing | Rule | - |
| Recognize the hire when they join | Rule: the email address must match | HR links an account with a different address |
| Write the welcome message | Claude writes, code checks the facts, a second Claude call looks for invented claims | The manager can add their own greeting |
| Record the four checks in the offer letter: agreement, background, references, right to work | - | HR |
| Withdraw after signing | - | HR, with a reason |
| Mark as onboarded, open the team channel, tell the hire and HR | Rule: joined, and every check cleared | - |
| Suggest first-week tasks from the job post | Claude writes, code and a second Claude call check them | HR changes them on the profile, as agreed with the manager |

Claude gets the name, role, team, start date, manager and job responsibilities. It never gets scores, feedback, research or pay. Code refuses a message with a wrong fact, a link, a number, a quote, a promise or a request for personal documents. A second Claude call then looks for claims that are not in the facts. If either refuses, Claude gets one more try. After that a standard text is sent, and the profile says so. These checks lower the risk but do not remove it, so the profile shows every message. The benefits on the onboarding page are copied from the signed letter. The policies, paperwork and team details are samples. They differ by country, team and type of job, and HR has to confirm them before real use.

**Limits**

- Slack's API can invite people to a workspace only on an Enterprise plan. This app emails the workspace's join link instead.
- New hires join as regular members. Internal channels are private, so they see only the welcome channel, but they can also see the member list and message people. A real company would use guest accounts.
- When an offer is withdrawn, an admin has to remove the person in Slack. HR is reminded.
- The checks are recorded by hand. A real setup would connect a background check provider.

### Set up Slack

1. Create a Slack app with the bot permissions listed in `.env.example`, install it, and fill in the four `SLACK_` values.
2. Make the HR channel and every internal channel private, and add the app to the HR channel.
3. Under Event Subscriptions, enter `<APP_URL>/api/webhooks/slack` and add the bot event `team_join`.
4. Call `POST /api/cron/onboarding` every minute with `CRON_SECRET`. It retries failed steps, and finds people whose join event was missed.

Without a Slack token, messages stay in the outbox and the profile has a button that simulates the join.

- Run `npm test -- tests/onboarding.test.ts tests/onboarding-content.test.ts tests/slack.test.ts` for the rules, the join event and repeated or failed steps.
- Run `node --import tsx --env-file-if-exists=.env.local src/features/onboarding/eval.ts` for eleven checks of Claude's messages and tasks, including hostile job text, and ten of the second check.
