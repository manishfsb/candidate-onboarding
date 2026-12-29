/** Finds open jobs that a new one would repeat. A rule, because the title and the place decide it. */

export interface OpenJob { id: string; title: string; location: string }

const clean = (text: string) => text.toLowerCase().replaceAll("&", " and ").match(/[\p{L}\p{N}+#]+/gu) ?? [];
const SHORT: Record<string, string> = { sr: "senior", jr: "junior", mgr: "manager", eng: "engineer" };

/** "Sr. Engineer, Backend" and "Backend Senior Engineer" are the same title. "(SDR)" only repeats it. */
const titleKey = (title: string) =>
  clean(title.replace(/\([A-Z]{2,5}\)/g, " ")).map((word) => SHORT[word] ?? word).sort().join(" ");

const NAMES: Record<string, string> = { nyc: "new york", "new york city": "new york", sf: "san francisco", us: "united states", usa: "united states", uk: "united kingdom" };

/** The cities or countries of a location, without how the work is done. "Austin, TX (Hybrid)" is "austin". */
function places(location: string) {
  return location.split(/\s+or\s+|\s+and\s+|[;/|&•]/i).map((part) => {
    const [first = ""] = part
      .replace(/\b(fully|remote|hybrid|on[- ]?site|in[- ]person|in[- ]office|office|only)\b/gi, " ")
      .split(/[,()]/).map((piece) => clean(piece).filter((word) => !["in", "within", "from", "the"].includes(word)).join(" ")).filter(Boolean);
    return NAMES[first] ?? first;
  });
}
const remote = (location: string) => /\bremote\b/i.test(location);

/** "Remote" without a country covers every remote job, and "Hybrid" alone says nothing that tells two jobs apart. A person should look. */
function samePlace(a: string, b: string) {
  const [first, second] = [places(a), places(b)];
  if (first.some((place) => place && second.includes(place))) return true;
  const [known, alsoKnown] = [first.some(Boolean), second.some(Boolean)];
  return (!known && !alsoKnown) || (remote(a) && remote(b) && (!known || !alsoKnown));
}

export function sameJobs(job: { title: string; location: string }, open: OpenJob[]): OpenJob[] {
  const key = titleKey(job.title);
  return key && job.location.trim() ? open.filter((other) => titleKey(other.title) === key && samePlace(job.location, other.location)) : [];
}
