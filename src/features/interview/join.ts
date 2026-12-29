import { deliverTo, withoutTag } from "@/lib/demo-inbox";

/**
 * The meeting link for one interviewer. Someone signed in to several Google accounts joins with the one
 * that was invited, instead of the browser's first account. Google decides what happens when it is signed out.
 */
export function joinLink(meetLink: string, email: string): string {
  if (!/^https:\/\/meet\.google\.com\//.test(meetLink)) return meetLink;
  const url = new URL(meetLink);
  url.searchParams.set("authuser", withoutTag(deliverTo(email)));
  return url.href;
}
