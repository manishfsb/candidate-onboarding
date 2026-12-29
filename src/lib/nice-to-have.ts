/** Jobs keep one list of requirements, so optional ones say so in their text. Scoring reads this wording. */
export const OPTIONAL_PREFIX = "Nice to have: ";

export function splitRequirements(requirements: string[]) {
  const isNice = (text: string) => text.startsWith(OPTIONAL_PREFIX);
  return {
    requirements: requirements.filter((text) => !isNice(text)),
    niceToHave: requirements.filter(isNice).map((text) => text.slice(OPTIONAL_PREFIX.length)),
  };
}

/** The other way round. A line that already says "Nice to have" does not say it twice. */
export const joinRequirements = (requirements: string[], niceToHave: string[]) => [
  ...requirements,
  ...niceToHave.map((text) => OPTIONAL_PREFIX + text.replace(/^nice[ -]to[ -]haves?:?\s+/i, "")),
];
