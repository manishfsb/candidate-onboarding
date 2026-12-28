import { recruitingInbox } from "@/features/needs-you/digest";
import { deliverTo, withoutTag } from "@/lib/demo-inbox";
import { adjustmentsOf, type Interview } from "./store";

/** Whether the recruiting inbox is also where this interviewer's mail goes, as with a recruiter who interviews. */
export const isRecruiter = (i: Interview, inbox: string) => withoutTag(deliverTo(i.interviewer_email)) === withoutTag(inbox);

/** Whether this interviewer may read what the candidate wrote about an adjustment. When Google cannot say who the recruiter is, nobody may. */
export async function mayReadAdjustments(i: Interview): Promise<boolean> {
  if (!adjustmentsOf(i).length) return false;
  try {
    return isRecruiter(i, await recruitingInbox());
  } catch (error) {
    console.error(`Could not look up the recruiting inbox for interview ${i.id}:`, error instanceof Error ? error.message : error);
    return false;
  }
}
