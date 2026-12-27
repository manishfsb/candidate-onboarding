/** Delays and limits of the "Needs you" list. */
export const limits = {
  /** Someone who waits longer than this is on the list. */
  waitHours: 24,
  /** The app gets this long to finish a step by itself, such as scoring or finding times. */
  appMinutes: 60,
  /** An unanswered calendar invite matters once the interview is this close. */
  inviteHours: 24,
  /** An offer is a big decision, so nobody is chased for a signature before this. */
  offerDays: 7,
  /** An offer that closes this soon is urgent, also before `offerDays`. */
  signingHours: 72,
  /** Open onboarding checks are urgent this long before the first day. */
  startDays: 3,
  /** The same thing for this many people or more becomes one row, so it cannot bury the rest. */
  foldFrom: 4,
  /** Rows shown on the homepage before "Show more". */
  homeRows: 5,
  /** People invited in one go. A longer list takes a second click. */
  inviteAtOnce: 30,
  /** The daily message goes out once a day, after this hour in this time zone. */
  digestHour: 9,
  digestZone: "America/New_York",
  digestLines: 12,
  /** Names shown for a folded row. */
  digestNames: 8,
  /** How many people the message puts first. */
  digestPicks: 3,
};
