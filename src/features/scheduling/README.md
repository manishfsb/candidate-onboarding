# Scheduling

Books an interview after someone is shortlisted. No recruiter is needed unless something is unclear.

## How it works

1. A shortlist, by Claude or a person, calls `beginScheduling()`.
2. Code finds free 45-minute times on the interviewer's Google Calendar in the next 5 business days and holds 3 to 5 of them.
3. The candidate gets an email with a "Choose a time" button. The page is a week calendar of the interviewer's free blocks in the two weeks after the email, with the held times marked as suggestions. The candidate picks a block, then any quarter-hour start that leaves 45 free minutes. A gap that is too short is not shown. The page never shows what the interviewer is doing. Closing it with the × sends and cancels nothing, and the link in the email keeps working.
4. A picked time is booked at once. It becomes a Google Calendar event with a Meet link, the interviewer is down as Yes, and Google emails the candidate an invite. The holds are removed. When a notetaker is connected, the first email and the invite both say so and how to refuse it.
5. If nothing fits, a checkbox opens two more weeks. A time there sends the interviewer a calendar invite. Until they answer, the candidate cannot choose another time. Their Yes books it and adds the candidate to the same event. After a No, the candidate gets an email to choose again, and that time is not offered to them again.
6. For anything else there is a text box.
   - **With a chosen time**, the text is sent together with the booking. A recruiter always sees it, and it never changes the booking. The interviewer does not see it, because it can be about someone's health.
   - **When no time suits**, Claude reads the message, code finds matching free times, and the interviewer approves or declines by link. A declined reason limits the next search. If the message says only where they are, the page asks for hours and keeps their text in the box.
   - **Time differences:** the calendar only shows the interviewer's working hours. For a message from another time zone, 7 AM to 10 PM is searched too when nothing in working hours matches. The email tells the interviewer. Nights on the candidate's clock are never proposed unless they named that hour.
7. A booked candidate can move the interview from the same link, up to 24 hours before it and at most 3 times.
   - A time in the first two weeks replaces the booking at once. A later one waits for the interviewer's Yes, and the booking stays until then.
   - No extra times are held while they look. The page reads the calendar again and leaves out times held or booked for others.
   - The old time is given up in the same database transaction that books the new one, so a clash leaves the old booking as it was. It is then free for other candidates.
   - The new invite goes out first. Then the old event is cancelled and Google tells both guests.
8. A timed job sends the reminder, reads the answers from Google Calendar, and finishes anything that failed.

## What the recruiter sees

The candidate's current stage shows each step from left to right: times sent, reminder, reply, booking. The dotted last step is what the app does next and when. It follows the same rules as the timed job (`timeline.ts`). Below it, a small calendar shows the times that are held or waiting for the interviewer, on the recruiter's clock. The time of a booking is saved only for the first interview. For later ones the last step says "Interview booked", without saying when. The page loads its data again when the next step is due and when someone comes back to the tab.

## Two candidates can never get the same time

- **Postgres decides.** The `no_overlapping_slots` rule refuses any two active times that overlap for one interviewer, even when two requests arrive in the same instant. The app then tries the next free time.
- **Free times that are not held are checked twice.** The page reads the calendar when it opens, and again when someone picks a time. If two candidates pick the same one, Postgres accepts the first and the other is asked to choose again.
- **Suggested times stay held until the final choice.** They are held in the database and shown as tentative events in Google Calendar, so people who book the interviewer directly see them as busy.
- **Interviewers who share one calendar** also wait for each other and check each other's times.
- **Google is updated after the database.** If Google fails, the booking is kept and the step is retried. The same time always gets the same Google event id, so a retry cannot create a second event. The id is saved as `pending:...` before the call, so an event whose answer was lost can still be removed. Use `isPlaced()` in `events.ts` to check that Google confirmed it.

## What automates each step

| Step | Done by | A person decides |
|---|---|---|
| Find free times, hold them, send them | Rule | - |
| Book a free time in the first two weeks | Rule | - |
| Ask about a later time, read the answer, tell the candidate | Rule | Interviewer answers the invite |
| Read "Thursday after 3, I'm in London" | Claude. Code checks the quote, dates, hours and time zone | Interviewer approves the time |
| Read why an interviewer declined | Claude, checked the same way | Interviewer |
| Move a booked interview | Rule | Interviewer, for a time after the first two weeks |
| Withdrawal, question, adjustment or unclear message | Claude sorts it | Recruiter replies |
| Reminder after 48 hours, flag after 48 more | Rule | Recruiter |
| Detect Yes, No or a deleted event | Rule | Recruiter, for No or deleted |
| Free the times when someone is rejected | Rule | - |

If Claude fails, the message goes to a recruiter and the first times stay available.

## Running it

- `POST /api/cron/scheduling` runs the timed job. Call it every few minutes with `Authorization: Bearer <CRON_SECRET>`.
- `npm run eval:scheduling` checks how Claude reads 23 invented messages, twice each. On 2026-12-26 with Claude Haiku 5.5, 46 of 46 passed, on the first run after five cases about time zones and notes were added. The day before, with 18 messages, the last two runs passed 35 of 36 each. Both misses were the same message, "I pick up my kids until 3 that afternoon": one reading was too narrow and one went to a person. Neither allowed a time that had been ruled out. Earlier runs passed 27 of 28, 30 of 30 twice, and 32 of 34. In the last of those Claude read "6/1" as January 6, so code now sends such dates to a person. It is a small set, written by the builder, so it does not show how often real messages are misread.
- `DEMO_INBOX` sends mail for made-up addresses to one real inbox.
- Working hours, holidays and search limits are in `availability.ts`. Delays are in `src/lib/config.ts`.

## Known limits

- The invite answer is read on a timer. Google can also notify an app at once, but that needs a public web address.
- Holidays are US federal holidays for every interviewer.
- A meeting added to the interviewer's calendar on top of a held time is not noticed when that candidate picks a time there.
- Only the interviewer's calendar is checked. The app cannot see the candidate's.
- After booking, a change request written as a message goes to the recruiter. So does any change in the last 24 hours.
- An interviewer who changes their own answer to No after the booking is not noticed.
- Google may still ask a guest to answer when they were added as Yes. That depends on their calendar settings.
- Links in emails use `APP_URL`, so they open for other people only when the app is deployed.
- Two interviewers on one calendar are recognised by an empty setting, `GOOGLE_CALENDAR_ID` or the same address. The word `primary` and the address of that same account are not recognised as one calendar, so leave the interviewer's `calendar_id` empty for the default one.
