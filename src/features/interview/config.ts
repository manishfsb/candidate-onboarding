/** Delays and limits of this phase. */
export const limits = {
  /** The guide is emailed this long before the interview. */
  guideHoursBefore: 24,
  /** The questions wait this long for online research that is still running. */
  researchMinutes: 15,
  /** With a notetaker, feedback is asked for once Claude has read the transcript. Without a transcript, this long after the planned end. */
  askWithoutNotesMinutes: 45,
  remindAfterHours: 24,
  /** The notetaker is asked this long before the start, because it took about two minutes to reach a call. */
  notetakerMinutesBefore: 2,
  lateAfterReminderHours: 24,
  /**
   * Fireflies reports a transcript by webhook. In case that gets lost, it is asked too: from some minutes into the
   * call, because calls can end early, every 2 minutes until feedback is asked for without it, then every 10.
   * That covers about 3 hours after the call, with 55 of the 500 requests that the free plan allows in a day.
   */
  lookAfterMinutes: 10,
  lookEveryMinutes: 2,
  notesTries: 55,
  /** Older interviews are left alone by the timed job. */
  daysBack: 14,
  /** Takeaways and topic notes together. */
  maxNotes: 10_000,
  maxTakeaways: 4_000,
  maxTopicNote: 600,
  maxTopics: 8,
  maxTranscript: 200_000,
};

export interface Purpose {
  /** Shown to the interviewer. */
  aim: string;
  /** Told to Claude. */
  focus: string;
  /** The one thing that every plan for this round asks about. `standard` is used when Claude left it out. */
  ask: { topic: "role" | "focus"; text: string; standard: { title: string; question: string; listen_for: string } };
}

const MOTIVATION: Purpose["ask"] = {
  topic: "role", text: "Why this role interests them, and what they want to do next",
  standard: { title: "Interest in this role", question: "What interests you about this role and this company, and what do you want to do next?", listen_for: "A specific reason that fits the role, the company and their own plans." },
};

/**
 * What each round is for. Claude drafts the interviewer's topics from this, and the interviewer changes them.
 * Who runs a round is set per job, in `job_interviewers`.
 */
export const PURPOSES = {
  only: {
    aim: "The only interview: the most important skills, experience and motivation.",
    focus: "This is the only interview. Cover the most important required skills, relevant experience and what is unclear on the resume.",
    ask: MOTIVATION,
  },
  screen: {
    aim: "Motivation, relevant experience, and how clearly they explain their own work.",
    focus: "This is a recruiter screen, and more interviews follow. The interviewer is a recruiter and not an engineer. Ask about behavior and motivation: why this company and this role, how they work with people who are not technical, how they explain their own work to them, and how they get things done when plans change quickly and there is little structure, which matters most for someone who comes from a large company. Also cover relevant experience and what is unclear on the resume. Leave technical detail and design problems to the next round. A strong answer must be something a recruiter can recognize without technical knowledge.",
    ask: MOTIVATION,
  },
  skills: {
    aim: "How they turn a need into something that works: scope, design, trade-offs and required skills.",
    focus: "This is a product design and skills interview. See how they get from a vague need to something people use: who it is for, what they build first, how they design it and why, what can go wrong, and how they know that it works. Go deep on the most important required skills through their own projects. Ask about one project that they started themselves, in any setting such as a job, a course or on their own: who it was for, why they chose it, and what they changed after people used it. Leave motivation and general background out, because the recruiter screen covered them.",
    ask: {
      topic: "focus", text: "How they would solve a realistic problem from this job, from the need to a first working version",
      standard: { title: "From a need to a first version", question: "Tell me about something you built from a vague request. How did you decide what to build first?", listen_for: "Who it was for, what they left out and why, and how they knew that it worked." },
    },
  },
  final: {
    aim: "Engineering rigor: architecture, code quality, testing, failures and running systems in production.",
    focus: "This is the last interview, and it is mostly technical. Judge engineering rigor: how they structure a system and why, how they write and review code, test it, handle errors and edge cases, protect data, find the cause of a failure, and run and monitor it in production. Go deeper than the earlier rounds into what they built themselves, down to concrete technical decisions and their limits. Most questions must be about engineering. Leave motivation and product scoping out, and settle an open point from an earlier round only if it matters for the decision.",
    ask: {
      topic: "focus", text: "How they would engineer a realistic system from this job so that it stays correct and reliable in production",
      standard: { title: "Reliable in production", question: "Tell me about a system you ran in production. How did you keep it correct, and how did you notice when it was not?", listen_for: "Concrete tests, checks and monitoring, and a real failure they found and fixed." },
    },
  },
} satisfies Record<string, Purpose>;

export function purposeOf(round: number, rounds: number): Purpose {
  if (round > 1) return round >= 3 && round >= rounds ? PURPOSES.final : PURPOSES.skills;
  return rounds > 1 ? PURPOSES.screen : PURPOSES.only;
}
