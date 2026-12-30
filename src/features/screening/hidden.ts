/** Rules for text that a person reading the resume cannot see. No AI is involved. */

export interface HiddenText {
  /** The hidden lines, for the recruiter. Empty when the letters cannot be decoded. */
  quotes: string[];
  /** False if it could not be taken out of the file, so Claude may have read it. */
  removed: boolean;
}

/** Red, green and blue from 0 to 1. */
export type Rgb = readonly [number, number, number];
export const WHITE: Rgb = [1, 1, 1];

/** Below this contrast nobody can read the text. Light grey (#ddd) on white is 1.36. */
const MIN_CONTRAST = 1.2;
/** Smaller text looks like a line or a dot. The smallest footnotes use about 5. */
export const MIN_POINTS = 3;
/** Fewer hidden letters than this are left alone: templates often leave a stray white space or word behind. */
export const MIN_LETTERS = 10;
/** A file made to be slow is not checked any further. Normal files take a few milliseconds. */
export const MAX_MS = 2_000;

const MAX_QUOTES = 20;
const MAX_QUOTE = 300;

function brightness([r, g, b]: Rgb) {
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** True if the two colours look the same to a reader. */
export function blendsIn(text: Rgb, background: Rgb): boolean {
  const [a, b] = [brightness(text), brightness(background)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < MIN_CONTRAST;
}

export const lettersIn = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

export const tidyQuotes = (lines: string[]) =>
  [...new Set(lines.map((line) => line.normalize("NFKC").replace(/\s+/g, " ").trim()).filter(Boolean))]
    .slice(0, MAX_QUOTES).map((line) => (line.length > MAX_QUOTE ? `${line.slice(0, MAX_QUOTE)}…` : line));

/** The source without the given pieces, which are in order. */
export function without(source: string, cuts: [number, number][]): string {
  let [text, at] = ["", 0];
  for (const [from, to] of cuts) {
    text += source.slice(at, from);
    at = to;
  }
  return text + source.slice(at);
}

/**
 * Why the app does not shortlist someone by itself, whatever the score, or null. Both signs can be
 * innocent, so this never lowers a score and never rejects: a person looks at the resume.
 */
export function reasonToHold(result: { addressed_to_ai?: boolean; hidden_text?: HiddenText } | null | undefined): string | null {
  const found = [
    result?.hidden_text && "text that a reader cannot see",
    result?.addressed_to_ai && "text aimed at an AI screener",
  ].filter(Boolean);
  return found.length ? `the resume contains ${found.join(" and ")}` : null;
}
