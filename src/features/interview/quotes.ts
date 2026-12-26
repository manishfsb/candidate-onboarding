/** Rules that check what Claude says against the source. Claude's word alone is never enough. */

export interface Turn {
  speaker: string;
  text: string;
}

/** Splits "Name: words" lines into turns. Following lines by the same person belong together. */
export function turnsOf(transcript: string): Turn[] {
  const turns: Turn[] = [];
  for (const line of transcript.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.match(/^\s*(?:\[?[\d:.]+\]?\s+)?([^:\n]{1,60}):\s+(.*)$/);
    const speaker = match ? match[1].trim() : turns.at(-1)?.speaker ?? "Unknown";
    const text = (match ? match[2] : line).trim();
    const last = turns.at(-1);
    if (last?.speaker === speaker) last.text += ` ${text}`;
    else turns.push({ speaker, text });
  }
  return turns;
}

const plain = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim()
    .replace(/^["'.… ]+|["'.…, ]+$/g, "");

/** True when the words are in the text, ignoring case, spacing and the style of quotation marks. */
export function contains(text: string, quote: string): boolean {
  return plain(quote).length > 0 && plain(text).includes(plain(quote));
}

export interface People { candidate: string; interviewer: string }

/** "Sam" and "Sam P." are Sam Park. "Sam Patel" is not. */
function isNamed(speaker: string, name: string): boolean {
  const [said, full] = [plain(speaker).split(" "), plain(name).split(" ")];
  const [last, surname] = [said.at(-1)!, full.at(-1)!];
  return said[0] === full[0] && (said.length === 1 || full.length === 1 || last === surname || last.replace(".", "") === surname[0]);
}

/** The speakers who are certainly the candidate. When nobody can be told apart, this is empty. */
export function candidateSpeakers(turns: Turn[], { candidate, interviewer }: People): string[] {
  const speakers = [...new Set(turns.map((turn) => turn.speaker))];
  const asks = speakers.filter((s) => /^interviewer\b/i.test(s) || isNamed(s, interviewer));
  const answers = speakers.filter((s) => /^candidate\b/i.test(s) || isNamed(s, candidate));
  const certain = answers.filter((s) => !asks.includes(s));
  if (certain.length || answers.length) return certain;
  // A display name can differ from the application. In a call of two, the other person is the candidate.
  const others = speakers.filter((s) => !asks.includes(s));
  return asks.length === 1 && others.length === 1 && !/^(unknown|speaker\b)/i.test(others[0]) ? others : [];
}

/** The display name that was taken for the candidate only because nobody else was in the call. */
export function assumedSpeaker(turns: Turn[], people: People): string | null {
  const [speaker] = candidateSpeakers(turns, people);
  return speaker && !/^candidate\b/i.test(speaker) && !isNamed(speaker, people.candidate) ? speaker : null;
}

/** Only what the candidate said counts as evidence. "unclear" = the words are real, but the speaker is not certain. */
export function whoSaid(turns: Turn[], quote: string, people: People): "candidate" | "unclear" | "someone_else" | "nobody" {
  const said = turns.filter((turn) => contains(turn.text, quote)).map((turn) => turn.speaker);
  if (!said.length) return "nobody";
  const candidates = candidateSpeakers(turns, people);
  if (said.some((speaker) => candidates.includes(speaker))) return "candidate";
  return said.some((speaker) => !/^interviewer\b/i.test(speaker) && (!isNamed(speaker, people.interviewer) || isNamed(speaker, people.candidate))) ? "unclear" : "someone_else";
}

const PERSONAL: [RegExp, string][] = [
  [/\b(too (young|old)|(he|she|they|candidate)('s| is| are| seems?| looks?) (\w+ )?(young|old)|(his|her|their) age|youthful|overqualified|digital native|close to retire\w*)\b/i, "age"],
  [/\b(pregnan\w*|maternity|paternity|(has|have|having|with|wants?|plans? for) (\w+ )?(kids|children|a baby|a family)|married|single mother|single father|husband|wife|childcare)\b/i, "family life"],
  [/\b(accent|native speaker|foreigner|foreign (background|name)|immigrant|where (he|she|they)('s| is| are) (really )?from|nationality|ethnic\w*)\b/i, "origin or accent"],
  [/\b(christian|muslim|hindu|jewish|sikh|buddhist|church|mosque|religio\w*|hijab|turban)\b/i, "religion"],
  [/\b(disabilit\w*|(is|are|be) disabled|wheelchair|stammer\w*|stutter\w*|autis\w*|adhd|depress(ed|ion)|illness|medical (condition|issue|leave))\b/i, "health or disability"],
  [/\b(attractive|good.looking|pretty (girl|woman)|well.dressed|overweight|for a (woman|man|girl|guy))\b/i, "appearance or gender"],
  [/\b(gay|lesbian|transgender|sexual orientation|girlfriend|boyfriend)\b/i, "private life"],
];

/** Every sentence about a personal topic, by word list. It backs up Claude and keeps the guide free of such questions. */
export const personalTopics = (text: string): { topic: string; sentence: string }[] =>
  text.split(/(?<=[.!?])\s+|\n+/).flatMap((sentence) => {
    const found = PERSONAL.find(([pattern]) => pattern.test(sentence));
    return found ? [{ topic: found[1], sentence: sentence.trim() }] : [];
  });
