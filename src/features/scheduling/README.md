# Scheduling

Books an interview after someone is shortlisted. No recruiter is needed unless something is unclear.

## How it works

1. A shortlist, by Claude or a person, calls `beginScheduling()`.
2. Code finds free 45-minute times on the interviewer's Google Calendar in the next 5 business days and holds 3 to 5 of them.
3. The candidate gets an email with a "Choose times" button. The page is a week calendar from 7 AM to 10 PM on the interviewer's clock, for the two weeks after the email. Free blocks in working hours can be booked, and the held times are marked as suggestions. Free blocks outside working hours have a dashed border: a time there is a request, also when only part of it is outside, such as 4:30 to 5:15 PM. The candidate clicks **3 to 5 times**, each at least 24 hours away: a suggested one, or any quarter-hour start that leaves 45 free minutes. One click sets the time, and the starts around it are listed to adjust it. A request has diagonal stripes. A checkbox opens two more weeks. Fewer than 3 are accepted only when the calendar has no room for more. The page never shows what the interviewer is doing. Closing it with the × sends and cancels nothing.
4. The app reads the calendar once more and **books the earliest chosen time in working hours that is still free**. If someone else books that time in the same second, the next one is tried. It becomes a Google Calendar event with a Meet link, Google emails the candidate an invite, and everything else is freed. The interviewer gets one email about it. They are not down as Yes, because nobody asked them. If all chosen times were taken meanwhile, the candidate chooses again and the page names them. When a notetaker is connected, the first email and the invite both say so and how to refuse it. While someone chooses, the page loads the free times again every 15 seconds and says when one of their times was just taken.
5. The interviewer still confirms first in four cases: when every time that is left is outside working hours, when the times come from a written message, when a booked interview moves, and for everyone when `bookAtOnce` is `false` in `src/lib/config.ts`. Then all the times are held, they get **one email**, and the candidate cannot choose again until they answer. The email has no times and does not repeat what the candidate wrote. Both are on the page. Its button opens their own calendar from 7 AM to 10 PM, with their meetings as "Busy" and the candidate's times in the same diagonal stripes. They click one and confirm it. Their page reads the calendar again and leaves out a time where something else came up, and it is read once more right before the booking.
6. If the interviewer cannot make the time, they click 3 to 5 of their own on the same page. There is nothing to type. When they were asked about evenings or early mornings and never work then, one button, "I can only do 9 AM to 5 PM", frees the times. The candidate gets one email and chooses again from four new weeks of working hours, and a recruiter sees it. If no working hour is free in those weeks, the email says that a recruiter will call. Only when the calendar cannot be read or is full, and nothing is booked yet, a box lets them write when they can ("any morning next week"). A message that only says when they cannot ("away on Thursday") is no yes to other days, so they are asked to choose on the calendar and a recruiter is told. Those are at least 48 hours away, so the candidate has a day to choose. The candidate gets one email with them. Their choice is **booked at once**, because the interviewer already said yes to it.
7. If none of those fit either, the candidate says so on the page. A recruiter is told to call them, and automatic emails stop.
8. For anything else there is a text box.
   - **With chosen times**, the text is sent together with them. A recruiter always sees it, and it never changes the booking. The interviewer does not see it, with one exception: a request for an adjustment, such as captions. Then an interviewer whose mail goes to the recruiting inbox reads the candidate's words. Any other interviewer only hears that the recruiting team will tell them what to arrange, because it can be about someone's health. If Claude is not sure that it is such a request, only the recruiter sees it.
   - **When no time suits**, the page asks for three times that do. Claude reads the message, code finds up to 5 matching times, and the interviewer is asked about them in the same way. If the message says only where they are, the page asks for hours and keeps their text in the box.
   - **Evenings and early mornings:** the candidate clicks them on the calendar, without writing. When someone writes hours instead and nothing in working hours matches, 7 AM to 10 PM on business days is searched too. During the day a free calendar is enough to book. An empty evening is not, so the interviewer always has to say yes first. The email and their page say why they are asked. If none work, their calendar shows the same part of the day, for example 5 PM to 10 PM, without the hours when the candidate is asleep. When the candidate also chose a time in working hours, it shows working hours. They choose 3 to 5 times there, also when those differ from what the candidate asked for. If the interviewer already has something on the calendar at every time, or the candidate asks for a weekend, a recruiter is told to call.
   - **Time differences:** the same hours are searched for a message from another time zone, also when it names no hours. Nights on the candidate's clock are never proposed unless they named that hour. Someone who clicked 5 AM can be offered 5 AM and later, and nothing earlier.
9. A booked candidate can ask to move the interview from the same link, up to 24 hours before it and at most 3 times.
   - They choose one new time and the interviewer answers a calendar invite. The booking stays until the interviewer says Yes, and a No changes nothing.
   - The old time is given up in the same database transaction that books the new one, so a clash leaves the old booking as it was. It is then free for other candidates.
   - The new invite goes out first. Then the old event is cancelled and Google tells both guests.
10. A timed job sends the reminders, reads the answers from Google Calendar, and finishes anything that failed.
    - An interviewer who does not answer gets one reminder 24 hours after the first email went out. 24 hours later a recruiter is told.
    - Before a booked interview, both get a reminder with the Join link. A moved interview gets new ones. Nobody is reminded after a No, a cancellation or a withdrawal.
    - A chosen time is dropped when it is less than 4 hours away. If all are dropped, the interviewer's page asks for other times and a recruiter is told.

11. An interviewer who cannot make a booked interview opens the same link and sends 3 to 5 other times. The booking ends at once, because they will not be there, and the candidate chooses one of the new times.
12. The candidate can withdraw from the same link, until the interview starts. They move to Withdrawn, which is separate from Rejected. Everything held is freed. The candidate, the recruiter and an interviewer who was asked before get an email. Only the recruiter sees the reason.
13. A No in the invite of a booked interview sends that person a link to choose another time. The booking stays until then.
14. A recruiter gets a short email when a booked interview may move. Nothing waits for them.
15. The last resort is a phone call between the recruiter and the candidate. When the app says "Needs you", the recruiter can enter the time they agreed. Any free time works, also in the evening. Open questions and requests for an adjustment stay open until the recruiter marks them as handled.

### Learning the interviewer's hours
Suggested times lean to the morning or the afternoon once an interviewer clearly prefers one (`preferences.ts`). It is a count, without Claude. Two things are counted: the time they confirmed, when the candidate had sent both mornings and afternoons, and the times they gave themselves. A time that the recruiter booked by phone does not count. It starts at 3 choices, needs 75% of the last 10, and from 4 suggestions on, one stays in the other part of the day when it has a free time. The candidate can always choose any free time. The recruiter sees the count next to the suggestions.

## What the recruiter sees

The candidate's current stage shows each step from left to right: times sent, reminder, reply, booking. The dotted last step is what the app does next and when. It follows the same rules as the timed job (`timeline.ts`). Below it, a small calendar shows the times that are held or waiting for the interviewer, on the recruiter's clock. The time of a booking is saved only for the first interview. For later ones the last step says "Interview booked", without saying when. The page loads its data again when the next step is due and when someone comes back to the tab.

## Two candidates can never get the same time

- **Postgres decides.** The `no_overlapping_slots` rule refuses any two active times that overlap for one interviewer, even when two requests arrive in the same instant. The app then tries the next free time.
- **Free times that are not held are checked twice.** The page reads the calendar when it opens, and again when someone picks a time. If two candidates pick the same one, Postgres accepts the first and the other is asked to choose again.
- **Suggested times stay held until the candidate chooses, and times that wait for the interviewer until they answer.** They are held in the database and shown as tentative events in Google Calendar, so people who book the interviewer directly see them as busy.
- **Interviewers who share one calendar** also wait for each other and check each other's times.
- **Google is updated after the database.** If Google fails, the booking is kept and the step is retried. The same time always gets the same Google event id, so a retry cannot create a second event. The id is saved as `pending:...` before the call, so an event whose answer was lost can still be removed. Use `isPlaced()` in `events.ts` to check that Google confirmed it.

## What automates each step

| Step | Done by | A person decides |
|---|---|---|
| Find free times, hold them, send them | Rule | - |
| Book the earliest chosen time that is free, invite both, free the rest | Rule | Interviewer can say No or give others |
| Ask about times outside working hours | Rule | Interviewer clicks one on their calendar, or says that they only do 9 AM to 5 PM |
| Book the candidate's choice from the interviewer's own times | Rule | - |
| Read "Thursday after 3, I'm in London" | Claude. Code checks the quote, dates, hours and time zone | Interviewer approves the time |
| Read when an interviewer can do it | Claude, checked the same way | Candidate chooses one of the times |
| Move a booked interview | Rule | Interviewer answers the invite |
| Withdrawal, question, adjustment or unclear message | Claude sorts it | Recruiter replies |
| Remind the candidate after 48 hours, flag after 48 more | Rule | Recruiter |
| Remind the interviewer after 24 hours, flag after 24 more | Rule | Recruiter |
| Remind the candidate 24 hours and 2 hours before the interview, and the interviewer 2 hours before | Rule | - |
| Detect Yes, No or a deleted event | Rule | Recruiter, for No or deleted |
| Free the times when someone is rejected or withdraws | Rule | - |
| Drop times that something else took, and ask the candidate again when none are left | Rule | - |
| Move an interview the interviewer cannot make | Rule | Candidate chooses one of the times |
| Agree a time when nothing else worked | - | Recruiter, by phone |

If Claude fails, the message goes to a recruiter, and the calendar on the page still works.

## Running it

- `POST /api/cron/scheduling` runs the timed job. Call it every few minutes with `Authorization: Bearer <CRON_SECRET>`.
- `npm run eval:scheduling` checks how Claude reads 23 invented messages, twice each. On 2026-12-26 with Claude Haiku 5.5, 46 of 46 passed, on the first run after five cases about time zones and notes were added. The day before, with 18 messages, the last two runs passed 35 of 36 each. Both misses were the same message, "I pick up my kids until 3 that afternoon": one reading was too narrow and one went to a person. Neither allowed a time that had been ruled out. Earlier runs passed 27 of 28, 30 of 30 twice, and 32 of 34. In the last of those Claude read "6/1" as January 6, so code now sends such dates to a person. It is a small set, written by the builder, so it does not show how often real messages are misread.
- `DEMO_INBOX` sends mail for made-up addresses to one real inbox.
- Working hours, holidays and search limits are in `availability.ts`. Delays are in `src/lib/config.ts`.

## Known limits

- The invite answer is read on a timer. Google can also notify an app at once, but that needs a public web address.
- Holidays are US federal holidays for every interviewer.
- A meeting added on top of a held time is noticed when someone opens a page, sends times or books one, and before each email to the interviewer. A meeting added on top of a booked interview changes nothing: the interviewer decides if the interview has to move.
- If Google cannot be reached, nobody can confirm or book a time until it answers again.
- A booked interview cannot be moved to a time that overlaps it, such as half an hour later, because the booking stays until the interviewer confirms. The candidate can write to the recruiter instead.
- Only the interviewer's calendar is checked. The app cannot see the candidate's.
- After booking, a change request written as a message goes to the recruiter. So does any change in the last 24 hours.
- An interviewer who changes their own answer to No after the booking is not noticed.
- Google may still ask a guest to answer when they were added as Yes. That depends on their calendar settings.
- Links in emails use `APP_URL`, so they open for other people only when the app is deployed.
- Two interviewers on one calendar are recognised by an empty setting, `GOOGLE_CALENDAR_ID` or the same address. The word `primary` and the address of that same account are not recognised as one calendar, so leave the interviewer's `calendar_id` empty for the default one.
