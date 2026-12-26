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

const firstWord = (name: string) => plain(name).split(" ")[0];

/** Only what the candidate said counts as evidence. A question from the interviewer does not. */
export function saidByCandidate(turns: Turn[], quote: string, interviewer: string): boolean {
  return turns.some((turn) =>
    !/^interviewer\b/i.test(turn.speaker) && firstWord(turn.speaker) !== firstWord(interviewer) && contains(turn.text, quote));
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

/** A word list for personal topics. It backs up Claude and keeps the guide free of such questions. */
export function personalTopic(text: string): { topic: string; sentence: string } | null {
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/))
    for (const [pattern, topic] of PERSONAL) if (pattern.test(sentence)) return { topic, sentence: sentence.trim() };
  return null;
}
