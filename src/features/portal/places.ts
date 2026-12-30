const UNITED_STATES = "United States";
/** Our two US offices, and the ways a job post may name the country. "us" in small letters is a word. */
const inTheUs = (place: string) => /\b(?:new york|san francisco|united states)\b/i.test(place) || /\bUSA?\b/.test(place);

/** Where a job can be done, for people who only want some countries. "India or Nepal (On-site)" is two places. */
export const placesOf = (location: string): string[] => [...new Set(
  location.replace(/\s*\([^()]*\)\s*$/, "").split(/\s+or\s+/)
    .map((place) => (inTheUs(place) ? UNITED_STATES : place.trim())).filter(Boolean),
)];

/** Reads well after "roles in". */
export const placeName = (place: string) => (place === UNITED_STATES ? "the United States" : place);
