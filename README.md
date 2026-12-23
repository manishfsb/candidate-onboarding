# Candidate Onboarding

An AI-assisted hiring pipeline, from job listing to the new hire's first day on Slack.

## Run it

Needs Node 22 or newer. No keys are required: any service without a key runs as a mock, and the dashboard says which.

```bash
npm install
npm run dev
```

Open http://localhost:3000. The hiring dashboard is at `/admin`.

- Copy `.env.example` to `.env.local` and add keys to turn on real services.
- With `DATABASE_URL` set, run `npm run db:setup` once to create the tables and demo candidates.
- `npm run db:reset-local` deletes the local demo database. Stop the app first.
- `npm run check` runs the type check, lint, tests and build.
