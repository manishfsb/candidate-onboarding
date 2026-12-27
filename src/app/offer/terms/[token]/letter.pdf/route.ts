import { getDb } from "@/lib/db";
import { letterResponse } from "@/features/offer/letter-pdf";
import { letterOf, readRequest } from "@/features/offer/service";

/** The letter for the hiring manager, without the signer's IP address and fingerprint. It needs their private link. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const found = await readRequest(await getDb(), (await params).token);
  return letterResponse(request, found && letterOf(found.offer, found.person));
}
