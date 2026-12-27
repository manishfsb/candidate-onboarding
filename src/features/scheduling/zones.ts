/** Time zones and their names. No settings in here, because the browser uses it too. */

/** Every place with an open role. Add a line when a role opens somewhere else. */
export const ROLE_ZONES: Record<string, string> = {
  "America/New_York": "New York",
  "America/Los_Angeles": "California",
  "Asia/Kolkata": "India",
  "Asia/Kathmandu": "Nepal",
};
export const OTHER_US_ZONES: Record<string, string> = {
  "America/Chicago": "Central Time",
  "America/Denver": "Mountain Time",
  "America/Phoenix": "Arizona",
  "America/Anchorage": "Alaska",
  "Pacific/Honolulu": "Hawaii",
  "America/Puerto_Rico": "Puerto Rico",
  "Pacific/Guam": "Guam",
  "Pacific/Pago_Pago": "American Samoa",
};
const PLACES = { ...ROLE_ZONES, ...OTHER_US_ZONES };

/** Browsers only know these as "GMT+5:30" and so on. None of them changes its clocks. */
const SHORT: Record<string, string> = {
  "Asia/Kolkata": "IST", "Asia/Kathmandu": "NPT", "Pacific/Guam": "ChST", "Pacific/Pago_Pago": "SST",
};
/** Chrome still reports the old spelling of these two. */
const RENAMED: Record<string, string> = { "Asia/Calcutta": "Asia/Kolkata", "Asia/Katmandu": "Asia/Kathmandu" };
export const currentName = (zone: string) => RENAMED[zone] ?? zone;

export const isTimezone = (name: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
};

const part = (zone: string, at: Date, timeZoneName: "short" | "shortOffset") =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName }).formatToParts(at).find((p) => p.type === "timeZoneName")!.value;

/** "EST", or "EDT" in summer. Places without a common short name give "GMT+1". */
export const zoneShort = (zone: string, at: Date) => SHORT[currentName(zone)] ?? part(zone, at, "short");
export const zonePlace = (zone: string) => PLACES[currentName(zone)] ?? zone.split("/").at(-1)!.replaceAll("_", " ");

/** For example "New York (EST, GMT-5)". */
export function zoneLabel(zone: string, at: Date): string {
  const [place, short, offset] = [zonePlace(zone), zoneShort(zone, at), part(zone, at, "shortOffset")];
  if (place === short) return place;
  return `${place} (${short.startsWith("GMT") ? offset : `${short}, ${offset}`})`;
}
