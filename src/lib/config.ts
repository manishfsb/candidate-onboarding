/** Settings in one place. Phases must read delays and limits from here. */

function numberFromEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) ? value : fallback;
}

export const config = {
  appUrl: () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, ""),
  /** How long a dashboard sign-in lasts, without and with "Remember me". */
  signIn: { hours: 12, rememberedDays: 30 },
  /** These jobs stay open when an offer is signed or the hire is onboarded. The first one is the job of the demo. */
  keepOpenJobs: ["ai-product-operator-new-york-city"],
  claudeModel: "claude-haiku-5-5",
  resume: {
    maxBytes: 4 * 1024 * 1024, // Vercel rejects request bodies above 4.5 MB
    types: {
      "application/pdf": "pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    } as Record<string, string>,
  },
  roleMatching: {
    compareRoles: 10, // full job descriptions compared with one resume
    showRoles: 5,
  },
  scheduling: {
    slotMinutes: 45,
    minOptions: 3,
    maxOptions: 5,
    businessDaysAhead: 5,
    /** How many times a candidate sends, and how many an interviewer offers when none of those work. */
    minChoices: 3,
    maxChoices: 5,
    /**
     * The earliest time a candidate sends that is still free is booked at once, and both get the Google invite.
     * With `false`, all of their times are held until the interviewer confirms one.
     */
    bookAtOnce: true,
    /** From the candidate's choice to the interview, at least. */
    noticeHours: 24,
    /** An interviewer can still confirm a time until this long before it. */
    confirmHours: 4,
    /** Times an interviewer offers are further away, so the candidate has a day to choose. */
    offerNoticeHours: 48,
    interviewerReminderHours: 24,
    flagAfterInterviewerReminderHours: 24,
    nudgeAfterHours: numberFromEnv("NUDGE_AFTER_HOURS", 48),
    flagAfterNudgeHours: numberFromEnv("FLAG_AFTER_NUDGE_HOURS", 48),
    /** Suggested times lean to the part of the day an interviewer chose in this share of their last choices, once there are enough of them. */
    habitFrom: 3,
    habitShare: 0.75,
    habitLast: 10,
    /**
     * Emails before a booked interview, in hours before it starts. `until` = skipped when it would go out later than this.
     * `quietHours` = not this soon after someone booked or moved it. The interviewer gets their plan a day before.
     */
    reminders: [
      { who: "candidate", hours: 24, until: 20, quietHours: 6 },
      { who: "candidate", hours: 2, until: 0.25, quietHours: 0 },
      { who: "interviewer", hours: 2, until: 0.25, quietHours: 0 },
    ] as { who: "candidate" | "interviewer"; hours: number; until: number; quietHours: number }[],
  },
};

const has = (...names: string[]) => names.every((name) => Boolean(process.env[name]));

/** True when the keys for a real service are present. Otherwise its mock is used. */
export const isLive = {
  database: () => has("DATABASE_URL"),
  storage: () => has("SUPABASE_URL", "SUPABASE_SECRET_KEY"),
  ai: () => has("ANTHROPIC_API_KEY"),
  google: () => has("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"),
  notetaker: () => has("FIREFLIES_API_KEY"),
  slack: () => has("SLACK_BOT_TOKEN"),
};

export function serviceStatus() {
  return [
    { name: "Database", live: isLive.database(), mock: "local Postgres" },
    { name: "File storage", live: isLive.storage(), mock: "local folder" },
    { name: "Claude", live: isLive.ai(), mock: "sample answers" },
    { name: "Google Calendar and Gmail", live: isLive.google(), mock: "fake calendar, in-app outbox" },
    { name: "Fireflies", live: isLive.notetaker(), mock: "sample transcript" },
    { name: "Slack", live: isLive.slack(), mock: "in-app outbox" },
  ];
}
