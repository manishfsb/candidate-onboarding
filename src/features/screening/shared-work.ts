import { z } from "zod";

/**
 * Work that a candidate chose to show us, from when the interview page had a box for it. Nothing new is saved, but what
 * people already shared stays on their profile. It is never scored, and Claude never reads the note.
 */
export const SharedWork = z.object({ links: z.array(z.string()), note: z.string().nullable(), at: z.string(), saves: z.number() });
export type SharedWork = z.infer<typeof SharedWork>;

/** Null if there is nothing to show. */
export function readSharedWork(saved: unknown): SharedWork | null {
  const work = SharedWork.safeParse(saved).data;
  return work && (work.links.length || work.note) ? work : null;
}
