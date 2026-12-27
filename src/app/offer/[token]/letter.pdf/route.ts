import { getDb } from "@/lib/db";
import { letterResponse } from "@/features/offer/letter-pdf";
import { letterOf, readLink } from "@/features/offer/service";

/** The candidate's letter. It needs their private signing link. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const link = await readLink(await getDb(), (await params).token);
  return letterResponse(link && letterOf(link.offer, link.person));
}
