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
  maxNotes: 5_000,
  maxTranscript: 200_000,
};
