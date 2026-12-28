import { addDays, gridHours, isWeekend, piecesOf, type Piece } from "./clock";

/** Where held times go in the small calendar. No settings in here, because the browser uses it. */

export interface HeldTime { id: string; starts_at: Date; ends_at: Date; status: "held" | "awaiting_interviewer" | "confirmed" }
interface Placed extends Piece {
  slot: HeldTime;
  first: boolean;
  /** Has room for the label: the longer part of a time that runs past midnight. */
  labelled: boolean;
}

/** More columns than this are too narrow, so days without a time are then left out. */
const MAX_DAYS = 7;
/** Shows a little of the day around each time. */
const AROUND = 30;

export function heldDays(slots: HeldTime[], zone: string) {
  const pieces: Placed[] = slots.flatMap((slot) => {
    const parts = piecesOf(slot.starts_at, slot.ends_at, zone);
    const longest = parts.toSorted((a, b) => b.to - b.from - (a.to - a.from))[0];
    return parts.map((piece, n) => ({ ...piece, slot, first: n === 0, labelled: piece === longest }));
  });
  const used = [...new Set(pieces.map((piece) => piece.day))].sort();
  const all: string[] = [];
  for (let day = used[0]; day && day <= used.at(-1)!; day = addDays(day, 1)) if (used.includes(day) || !isWeekend(day)) all.push(day);
  const days = all.length > MAX_DAYS ? used : all;
  return {
    days: days.map((day, n) => ({
      day,
      /** Working days are left out before this one. */
      skipped: n > 0 && all.indexOf(day) - all.indexOf(days[n - 1]) > 1,
      pieces: pieces.filter((piece) => piece.day === day),
    })),
    hours: gridHours(pieces.map(({ from, to }) => ({ from: Math.max(0, from - AROUND), to: Math.min(24 * 60, to + AROUND) }))),
  };
}
