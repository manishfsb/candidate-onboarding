import { z } from "zod";
import { isAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { letterResponse } from "@/features/offer/letter-pdf";
import { letterOf, lookup } from "@/features/offer/service";

/** The letter for the recruiter. `id` is the application. `view=sent` leaves the signature out. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdmin(request.headers)) return new Response("Sign in to view letters.", { status: 401 });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return letterResponse(request, null);
  const found = await lookup(await getDb(), id).catch(() => null);
  const letter = found && letterOf(found.offer, found.person, true);
  const sent = new URL(request.url).searchParams.get("view") === "sent";
  return letterResponse(request, letter && sent ? { ...letter, signature: undefined, record: undefined } : letter);
}
