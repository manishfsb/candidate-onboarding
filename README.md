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
