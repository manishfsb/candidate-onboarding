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

- **Careers pages:** http://localhost:3000. Open to everyone, with no links to the dashboard.
- **Hiring dashboard:** http://localhost:3000/admin. Sign in as `admin` with your `ADMIN_PASSWORD`. It stays closed until that is set.

Useful to know:

- Add keys to `.env.local` to turn on real services. Restart the app after changing it.
- With `DATABASE_URL` set, run `npm run db:setup` to create the tables, the resume storage and 33 open roles. Repeat runs add only missing roles and keep your edits.
- `npm run db:reset-local` deletes the local database. Stop the app first.
- `npm run check` runs the type check, lint, tests and build.

## Offers and signatures

When all required interview rounds are complete, the recruiter emails the hiring manager a private link to the letter from the candidate's profile. The manager needs no login. The letter has its changeable parts as fields, and they start from the job post: the title, the place, equity if the post offers it, and the highest pay in the range. On-target earnings include commission, so a person enters the base pay for those roles. The manager fills in the letter itself, sees the finished PDF and approves it, which emails the candidate. The recruiter can also do all of this on the profile. The link works for 14 days, for one candidate. The recruiter can turn it off until the offer is sent. Asking again or withdrawing the offer also ends it.

Every letter uses one template with the logo, compensation, benefits, employment and condition sections. US letters have at-will and Form I-9 wording. Letters for other countries refer to local labor law. Code fills in the template and checks the exact text again before sending. Claude checks what the manager typed for contradictions, vague promises and notes that a candidate should not see. It quotes each problem, and the approver must explain why a flagged term is fine. The history records that reason. The benefits, equity and legal wording are samples and need a lawyer's review before real use. The candidate signs inside the letter: they type their name on the signature line, the date fills in, and they check a box to accept. The signed PDF shows all three. The candidate gets it by email as an attachment and can download it from the page. The letter opens as a PDF with numbered pages for the manager, the recruiter and the candidate. The server creates it from the saved text each time, so the text and its fingerprint remain the record. Phones, and names in alphabets that the PDF fonts do not cover, get the text version. Codex and Claude helped implement and test this phase.

The custom signing page keeps the letter, approval and signature in one database transaction history without requiring another account or a signing vendor. The emailed link is private. Anyone with it can read the letter and type the displayed name. This demonstrates consent and record integrity with mock people, without independent identity verification. Keep the admin outbox and request logs private. Set `APP_URL` to the public origin and use HTTPS when deployed.

Sending freezes the text, terms and SHA-256 hash. The page verifies the hash again before recording the typed name, consent, UTC time, IP and browser, then shows a printable receipt. Vercel supplies the client address. For local development Next supplies the forwarded address. Other hosts need a trusted proxy that overwrites that header. Signing closes at the earlier of 14 days or the end of the start date in UTC. Withdrawal disables the link immediately. The signed page remains accessible until the 14-day expiry. Signing updates the dashboard, alerts the reporting manager by email, and emails the candidate the signed PDF, so they keep a copy after the link closes. The PDF shows the signature, time, IP address and hash. The email itself does not show the IP address or hash. Failed messages can be retried from the profile, and a retry sends only the one that failed.

### Try locally

With the server stopped, run `node --import tsx src/features/offer/seed-local.ts` to add three mock candidates with completed interviews and feedback to local Postgres: one job with a pay range, one with commission and one in Nepal. This substitutes for scheduling and interviewing during testing. Use one of the profile paths it prints. To keep mail in the outbox and avoid remote data while using the configured admin password, run

```sh
DATABASE_URL= SUPABASE_URL= SUPABASE_SECRET_KEY= GOOGLE_CLIENT_ID= GOOGLE_CLIENT_SECRET= GOOGLE_REFRESH_TOKEN= DEMO_INBOX= APP_URL=http://localhost:3003 npm run dev -- --port 3003
```

Open the mock signing link on the profile. With Google credentials enabled the shared adapter sends via Gmail. Without an Anthropic key, the letter is the same and a warning asks for a manual check of the typed terms. These fallbacks allow testing without contacting anyone.

- Run `npm test -- tests/offer.test.ts` for isolated database tests.
- Run `node --import tsx --env-file-if-exists=.env.local src/features/offer/eval.ts` for six rule checks and, with a key, eleven checks of typed terms on made-up data, including hostile text.
