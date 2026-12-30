# Resume screening and candidate research

## Screening

`startScreening(applicationId)` in `src/lib` claims the work and calls `screenApplication`.

1. **Read.** Claude sees each PDF page, so columns and scans work. `mammoth` turns DOCX files into text. Clickable links are collected from both. Pictures (JPEG, PNG) are refused with a message asking for a PDF. Rules in code then take out text that a reader cannot see (see "Hidden text" below).
2. **Extract.** Claude lists facts only: skills, education, jobs with dates and what was done in each, achievements, and any total years the candidate claims. Code adds up the years from the job dates (`experience.ts`), counting overlaps once.
3. **Remove.** Code removes the name, contact details, graduation years and job dates. Each job keeps its length, such as "2.3 years".
4. **Score.** Claude rates each job requirement three separate times and must name the facts behind each rating. Code takes the middle rating of each and calculates the score, so the same ratings always give the same score. A requirement about years cannot be rated higher than the job dates allow, and a claim without dates counts as weak. The points are in `rubric.ts`. An identical resume for an identical job reuses its earlier score.
5. **Explain.** A last request writes the strengths, gaps, a rationale of at most 30 words, and a short name and note for each requirement, from the checked ratings. The rating step has no word limit, because a limit there made the same resume score 86 to 96 where it had scored 92 to 96. Code drops a strength or gap that its rating does not support. If this request fails, the score is kept and the reasons for each rating are shown instead.
6. **Choose skills.** One more request picks the skills that matter for this job, for display only. It can only point at skills on the candidate's list. The profile shows those and keeps the others one click away. If it fails, or for older screenings, the profile shows the skills that the ratings used as evidence.
7. **Save.** The score and the status change are saved in one transaction. A score at or above the job's `shortlist_threshold` moves the candidate to Shortlisted. A lower score stays in Screened. So does any resume with hidden text or text aimed at an AI, whatever its score: it appears in Needs you, and a person shortlists or rejects. AI never rejects anyone. The default threshold is 60.

After the points or a job's threshold change, run `npm run scores:recalculate`. It uses the saved ratings, so it makes no AI calls. It can shortlist someone who now passes, but never moves anyone back or changes a person's decision. It also leaves held resumes to a person. The script starts no research, but on the live site the timed check below does it for anyone it shortlists. Add `-- --research` to research everyone who is shortlisted and has none, however long ago.

`npm run eval:screening` checks the scoring against the real model. It needs `ANTHROPIC_API_KEY` and costs money.

The panel shows each requirement once, with the points it took off a low score. Opening a row shows the full requirement and the evidence. Below the threshold, code works out how many of the items missing from the resume would have to be confirmed to pass (`waysToPass` in `rubric.ts`). If that is one or two, they appear under "Worth asking". Otherwise the panel says "Not close".

The panel warns the recruiter when the claimed years are at least one year above the job dates, or when dates are missing.

## Hidden text

`hidden-docx.ts` and `hidden-pdf.ts` look for text that a reader cannot see, before Claude gets the file. They use no AI and no PDF library. What they find is taken out of the scored text, shown to the recruiter on the profile, and holds the application for a person. It never lowers a score.

| | Found | Not found |
|---|---|---|
| Both | Text in the colour of its background (contrast below 1.2), text below 3 points | Fewer than 10 hidden letters, text covered by a picture or a shape, text inside a picture, letters pressed into a thin line |
| Word | "Hidden" text, also when a style sets it. Page headers and footers | White text when a shape lies behind the page, in a text box without a fill, or in a table whose style has a dark colour. The background is not known there |
| PDF | Invisible drawing mode, see-through text, scaled-down text, text inside reused drawings | Encrypted files, text outside the page, hidden layers, text over a photo, a gradient or a shape that is not a plain rectangle, a scan whose searchable text differs from the picture |

When the background is not certain, the text counts as visible. This avoids false alarms on white names in dark headers. Text that gets through still reaches Claude, which looks for instructions but cannot tell that a job or a skill was invisible.

In a PDF the text is taken out in place, so the file keeps its size. If the file uses a compression that the code can open but not write, the profile says that the text may have counted.

## Research

Research starts by itself when a candidate is shortlisted, by AI or by a person. A timed check also starts it for anyone shortlisted in the last 2 days who has none, such as after a script moved them, and tries once more if the server stopped midway. At most 2 of these searches run at a time. Nobody is looked up before they are shortlisted. After a failure, the info icon next to the name offers "Try again". Finished research is kept and not repeated.

1. **Collect links.** Links come from the application and the resume. Usernames are completed to full addresses. GitHub's API gives the owner's name, employer, website and X account. Code also compares the email on the application with the emails in the account's public commits, inside the app. If no given account has it, GitHub is asked which account made public commits with that email. Claude never sees the email. GitHub and X also say if an account does not exist, and the panel then shows that the link leads nowhere. LinkedIn answers the same for real and made-up profiles, so a LinkedIn link can only be checked by searching.
2. **Search.** Claude uses web search and page reading to look for LinkedIn, X, and GitHub or portfolio pages, and compares them with the resume.
3. **Report.** A second request turns the notes into profiles and discrepancies.
4. **Check.** Code removes any profile whose link was not found, opened or given by the candidate. A link that only the candidate gave stays "Not confirmed". A GitHub account is confirmed by the email on the application (high) or by a whole employer name from the resume (medium), also when the search found it. The company field has to name the employer in full, so "Big Apple Media" is not Apple. In the bio only "at Meta" or "@Meta" counts, next to the candidate's name, because "I use Meta tools" is not a job. A matching name alone confirms nothing. If the account shows a different full name, the email counts as medium, with a note to ask, and the employer does not count. LinkedIn is judged only by its Experience and Education sections, each backed by a quote from the notes: both agree = high, one = medium, none = low. If only the school agrees and the jobs are all different, it stays low, because it may be someone else. LinkedIn posts and activity are thrown away, because other people often wrote them. A discrepancy is kept only if its source is a confirmed profile.
5. **GitHub projects.** For a confirmed GitHub account only, `projects.ts` reads up to 5 projects with stars, forks, languages and dates, the README of up to 3, and merged pull requests in other people's projects. Code compares stars, forks and the language with the resume. It never compares the year, because work is often uploaded years later. A language counts as different only after GitHub listed all languages of the project. One short request asks Claude if each README fits what the resume says: agrees, differs or unclear. The answer counts only with a quote that code finds in the README, and the profile shows the README's own words. For up to 2 projects that the resume names, the same request also gets up to 4 source files, chosen by code: named like the claim first, then starting points such as `main`, then the longest. The quote must be in the file, sign for sign, and the page shows the line from the file. A few files show little of a project, so "could not tell" is a normal answer.
6. **Brief.** A third request writes 2 to 4 sentences from the resume only. It never sees the web results. Code adds the sentence that says what was confirmed online and how many differences were found.

**Where it is shown.** Each platform's icon on the profile opens a small card when someone points at it: how sure we are that the page is theirs, then a tick, a grey cross or a flag for each fact, with the reason. The info icon next to the name opens a checklist: employment history, education, the GitHub account and the projects on the resume. A tick means confirmed, a grey cross means it could not be checked, and a flag is a difference that is worth asking about. Each row says why. Rules in code write it from the checked results (`online-summary.ts`), so it cannot claim more than was found. A tick for employment or education means that LinkedIn names the same employer or school. Dates can still differ, and a difference that was found gets a flag. X and the website are left to their icons. The findings on the icons need a mouse or a keyboard, so a phone shows only the checklist. If research confirmed another page than the candidate gave, the icon opens the confirmed one and the card names the other.

### What each source can show

| The profile says | Meaning |
|---|---|
| Confirmed, with high or medium confidence | The page is theirs, with the reason next to it |
| Nothing public found | Normal. Most people have no public X account, and much good code is private |
| Not confirmed | A page exists, but nothing proves whose it is. What it says is not shown |
| Experience hidden | LinkedIn did not show the jobs, usually because they are not public, so they were not compared |
| Worth asking about | A confirmed page and the resume say different things. A question for the interview, never a verdict |

`tests/fair-research.test.ts` runs eight people through these rules, with the expected result written first: nothing online, a quiet LinkedIn with private repositories, a LinkedIn page that cannot be opened, a namesake, a link to somebody else's account, a nickname on GitHub, other dates, and a stranger from the same school. It also checks that the score and stage stay the same.

### Work the candidate shares

The page where a candidate chooses an interview time has an optional box, "Anything you'd like us to see?". It lists the links from the application and takes up to three more, and a short note. This is for people whose best work is private, or is not code.

- Skipping it is never shown to the recruiter.
- The recruiter sees it under "From the candidate", behind the info icon next to the name. Nobody has checked it, and it never changes the score. Claude reads neither the note nor those links. It sees only the address and public details of a GitHub account.
- If no GitHub account is confirmed yet and one is added, the app reads it with the same ownership rules and without a new web search. Other links are only shown to the hiring team, because they may open something private.
- The secret link of an open interview is the permission. Each candidate can save five times, so the link cannot be used to start readings without end.

"No match" is a normal result. A matching name alone is never enough, and a handle that looks nothing like the name is never held against a candidate.

### GitHub

- It uses GitHub's free API and no web search. One candidate with one account takes about 12 to 16 requests, and more with several accounts. Source files come from GitHub's file server and do not count. Without a token GitHub allows 60 an hour from one address, and servers can share an address with others. `GITHUB_TOKEN` is optional and raises this to 5,000.
- After the limit it asks nothing more. The profile says so, and "Read GitHub again" completes the research without a new web search. The same button adds projects to research from before this existed. Only one person at a time can start it. A new reading replaces the differences of the earlier one, and a reading that fails removes nothing.
- If GitHub could not say who owns an account during the research, the second try confirms it by rules only: its public commits carry the email on the application, it names an employer from the resume, or it names the candidate and links to a confirmed profile. The same name alone is not enough.
- The number of merged changes is complete. The projects listed next to it come from the first 100.
- A project is matched to the resume by its full name. Claude may also pair them, but then a difference is not reported, because the pair can be wrong.
- A copied project (fork) is shown as a copy and never compared. A copy that was uploaded again cannot be recognized.
- The candidate writes both the resume and the README, so "agrees" is not proof. The profile shows the README's words, not "verified".
- A README with instructions for an AI is not compared, and the panel says so.
- A private, renamed or missing project is not a difference.
- `npm run eval:github` checks the comparison against the real model with 10 invented READMEs and 4 invented code files.

## Why research never decides

Research helps a recruiter prepare questions. It must never be the reason to move someone forward or to reject them.

| What can go wrong | Why | What we do |
|---|---|---|
| Someone else's words are credited to the candidate | LinkedIn shows posts that a person liked next to their own. In a test on a real resume, with its owner's consent, two such posts became "facts": a job offer and an internship that were not theirs | Posts and activity are thrown away. Only the Experience and Education sections count, each with a quote |
| The wrong person | Many people share a name. The same test found several with the same name | A name alone is never enough. A profile must agree on an employer or a school |
| The right profile is missed | The test never found the candidate's real X account. Private, new and rarely indexed profiles are missed too | "No match" is a normal result and is never held against anyone |
| The page is hidden or cannot be opened | LinkedIn hides work history from people who are not signed in | The panel says "hidden", which is different from "differs" |
| The page is out of date or wrong | Few people keep a profile current, and anyone can write anything on it. An online match does not prove a resume either | A difference is something to ask about |
| A false or copied link | Someone can link a well-known developer's account | The account's public commits have to carry the email on the application, or the account has to name an employer from the resume |
| It favours some people | Those with public profiles look more "verified". Parents, career changers, people whose employers own their code, and people who avoid social media for privacy or safety do not | Anyone can share work in the optional box. Being online earns no points, and findings list only what a page shows, never what is missing |
| Private details leak in | Profiles reveal age, origin, religion or family | Claude is told to leave them out. This is an instruction and not a guarantee |
| A page tries to instruct Claude | Anyone can write a web page | Pages are treated as data, and code checks every link |

This is what the code makes sure of:

- The score never uses research. It comes from the resume only and is saved first.
- Research cannot change a candidate's stage. A person decides on rejections and offers.
- A difference found online becomes a neutral interview question. In the decision summary it can be an open question, but code removes it as a point against the candidate when nothing else supports it.
- Failed, missing or "no match" research changes nothing for the candidate.

If research shows something that seems to matter, ask the candidate, and decide on their answer.

## Limits

- The application form does not ask for an X account, so it is found only if the resume, GitHub or a search shows it.
- Many LinkedIn pages hide the Experience section from people who are not signed in. The LinkedIn icon says which sections could be checked.
- LinkedIn and X block most page reading, so findings there often come from search previews and may be old.
- Private, new or rarely indexed profiles are not found.
- The email finds a GitHub account only if public commits carry the same address as the application. People who hide their email on GitHub, or apply with another one, stay "Not confirmed" unless an employer matches.
- Confidence levels are Claude's judgment. A recruiter should open the link before relying on it.
- School and employer names still reach the scoring step and can carry bias.
- Two readings of the same resume can differ. In one comparison the same candidate scored 61 and 74, because Claude noted different details from the resume. "Borderline" compares only the three ratings of one reading, so it does not catch this.
- Claude's ratings can still differ between runs. The panel marks a candidate as borderline when the three ratings fall on both sides of the threshold.
- Year-only dates such as "2020 - 2024" can be off by about half a year.
- Internships and part-time jobs count at full length in the total. Claude judges which jobs are relevant.
- Text inside pictures in a Word file is not read.

## Model

Every request uses `claudeModel` in `src/lib/config.ts`, now Claude Haiku 5.5 because of its low price. It passed all 11 checks in `npm run eval:screening` on 2026-12-27, for about 4 cents. One of them checks that work described only as a job duty counts as evidence. `npm run eval:research` checks identity matching with 8 invented people and pages, such as: the right person, a namesake, an uncertain match, a conflict in dates, instructions on a page and a link that cannot be opened. All 8 passed on 2026-12-29, before accounts were matched by email. The search step itself is not covered. Real research ran on three invented candidates and correctly confirmed no profile, for about 5 cents each. On one real resume, with its owner's consent, it confirmed the right LinkedIn and GitHub accounts among many people with the same name, for about 4 cents and 3 searches. It did not find the X account, which the resume does not mention. No larger model has been compared. To compare, change that line and run `npm run eval:screening` again. Haiku cannot pass a declined request to another model, so a declined resume goes to a person.

## Mocks

With no `ANTHROPIC_API_KEY`, scores come from simple word matching and research reports "no match" everywhere. Both are labelled "Mocked". Adding the key switches to the real versions with no code change.

A few sample and demo people get invented LinkedIn, X and GitHub profiles instead (`invented.ts`): a match, a difference or nothing found. They are built from the person's own resume, have no links, and say "Mocked" and "None of it is real". Their differences never reach the interview questions or the decision summary. `npm run demo:profiles` lists who they are for, and changes nothing without `--write` and names. Real research is covered and not deleted, and `--undo` shows it again.

## Future improvements

- **LinkedIn data.** There is no open API for this. LinkedIn's sign-in gives only a name, photo and email. Proxycurl, a popular scraping service, closed in July 2025 after LinkedIn sued it. Bright Data and People Data Labs still sell profile data. Before using either for hiring, a lawyer should check their terms, privacy law, and whether the data counts as a background report (FCRA in the US). They also match the wrong person sometimes, so the ownership rules above would still be needed.
- **X data.** The official API is paid per request. It would confirm accounts that a candidate gives us. It would not help the many people who do not post about work.
- **LinkedIn PDF.** Let the candidate upload the PDF that LinkedIn makes of their own profile. It shows the hidden jobs with their consent, and needs no scraping.
- **Sign in with GitHub.** This proves who owns an account even when the commit email is hidden.
- **Measure fairness.** Compare how often each source is confirmed across roles, countries and career stages.
- Accept JPEG and PNG resumes, and let a candidate replace an unreadable file.
- Compare scores with later interview results, and test for bias across many resumes.
- Run research in a job queue, so it does not depend on one long request.
