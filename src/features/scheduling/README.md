# Scheduling

Books an interview after someone is shortlisted. No recruiter is needed unless something is unclear.

## How it works

1. A shortlist, by Claude or a person, calls `beginScheduling()`.
2. Code finds free 45-minute times on the interviewer's Google Calendar in the next 5 business days and holds 3 to 5 of them.
3. The candidate gets an email with a private link and picks a time, or writes what suits them.
4. A picked time becomes a Google Calendar event with a Meet link. Google emails the invite. The other holds are removed.
5. For another time, Claude reads the message, code finds matching free times, and the interviewer approves or declines by link. A declined reason limits the next search.
6. A timed job sends the reminder, reads the Yes from Google Calendar, and finishes anything that failed.

## Two candidates can never get the same time

- **Postgres decides.** The `no_overlapping_slots` rule refuses any two active times that overlap for one interviewer, even when two requests arrive in the same instant. The app then tries the next free time.
- **Times stay held until the final choice.** All offered times are held in the database and shown as tentative events in Google Calendar, so people who book the interviewer directly see them as busy.
- **Interviewers who share one calendar** also wait for each other and check each other's times.
- **Google is updated after the database.** If Google fails, the booking is kept and the step is retried. The same time always gets the same Google event id, so a retry cannot create a second event. The id is saved as `pending:...` before the call, so an event whose answer was lost can still be removed. Use `isPlaced()` in `events.ts` to check that Google confirmed it.

## What automates each step

| Step | Done by | A person decides |
|---|---|---|
| Find free times, hold them, send them | Rule | - |
| Read "Thursday after 3, I'm in London" | Claude. Code checks the quote, dates, hours and time zone | Interviewer approves the time |
| Read why an interviewer declined | Claude, checked the same way | Interviewer |
| Withdrawal, question, adjustment or unclear message | Claude sorts it | Recruiter replies |
| Reminder after 48 hours, flag after 48 more | Rule | Recruiter |
| Detect Yes, No or a deleted event | Rule | Recruiter, for No or deleted |
| Free the times when someone is rejected | Rule | - |

If Claude fails, the message goes to a recruiter and the first times stay available.

## Running it

- `POST /api/cron/scheduling` runs the timed job. Call it every few minutes with `Authorization: Bearer <CRON_SECRET>`. "Check now" on a candidate's profile does the same for one interview.
- `npm run eval:scheduling` checks how Claude reads 18 invented messages, twice each. On 2026-12-25 with Claude Haiku 5.5, the last two runs passed 35 of 36 each. Both misses were the same message, "I pick up my kids until 3 that afternoon": one reading was too narrow and one went to a person. Neither allowed a time that had been ruled out. Earlier runs passed 27 of 28, 30 of 30 twice, and 32 of 34. In the last of those Claude read "6/1" as January 6, so code now sends such dates to a person. It is a small set, written by the builder, so it does not show how often real messages are misread.
- `DEMO_INBOX` sends mail for made-up addresses to one real inbox.
- Working hours, holidays and search limits are in `availability.ts`. Delays are in `src/lib/config.ts`.

## Known limits

- The invite answer is read on a timer. Google can also notify an app at once, but that needs a public web address.
- Holidays are US federal holidays for every interviewer.
- A meeting added to the interviewer's calendar on top of a held time is not noticed when the candidate picks it.
- After booking, a change request goes to the recruiter.
- Two interviewers on one calendar are recognised by an empty setting, `GOOGLE_CALENDAR_ID` or the same address. The word `primary` and the address of that same account are not recognised as one calendar, so leave the interviewer's `calendar_id` empty for the default one.
