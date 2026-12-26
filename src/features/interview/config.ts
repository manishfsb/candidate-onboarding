/** Delays and limits of this phase. */
export const limits = {
  /** The guide is emailed this long before the interview. */
  guideHoursBefore: 24,
  remindAfterHours: 24,
  lateAfterReminderHours: 24,
  /** Fireflies usually needs some minutes after a meeting. Asked every 10 minutes for 3 hours. */
  notesTries: 18,
  /** Older interviews are left alone by the timed job. */
  daysBack: 14,
  /** Takeaways and topic notes together. */
  maxNotes: 10_000,
  maxTakeaways: 4_000,
  maxTopicNote: 600,
  maxTopics: 8,
  maxTranscript: 200_000,
};

/** What each round is for. Claude drafts the interviewer's topics from this, and the interviewer changes them. */
export function focusOf(round: number, rounds: number): string {
  if (round > 1) return "This is a skills interview. Go deep on the most important required skills: real decisions, trade-offs and how they solve problems. Do not repeat what an earlier round already showed.";
  if (rounds > 1) return "This is a recruiter screen, and a skills interview follows. Cover motivation for the role, relevant experience, how they explain their own work, and what is unclear on the resume. Leave deep technical detail to the next round.";
  return "This is the only interview. Cover the most important required skills, relevant experience and what is unclear on the resume.";
}
