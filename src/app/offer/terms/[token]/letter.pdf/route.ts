import { getDb } from "@/lib/db";
import { letterResponse } from "@/features/offer/letter-pdf";
import { letterOf, readRequest } from "@/features/offer/service";

/** The letter for the hiring manager. It needs their private form link. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const found = await readRequest(await getDb(), (await params).token);
  return letterResponse(found && letterOf(found.offer, found.person));
}
