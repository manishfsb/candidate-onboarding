import { z } from "zod";
import { noResume, resumeFile } from "@/features/dashboard/resume-file";
import { isAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdmin(request.headers)) {
    return new Response("Sign in to view resumes.", { status: 401 });
  }

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return noResume();
  return resumeFile(await getDb(), id);
}
