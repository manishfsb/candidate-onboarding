import { z } from "zod";
import { ScreeningError } from "@/features/screening/errors";
import { readResume } from "@/features/screening/resume";
import { isAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";

const answer = (text: string, status = 200) => new Response(text, {
  status,
  headers: {
    // Never HTML: the words come from a stranger's file.
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  },
});

/** The plain text of a Word file, which browsers cannot show. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdmin(request.headers)) return answer("Sign in to view resumes.", 401);
  const { id } = await params;
  const missing = () => answer("This resume is missing or unavailable. Please try again later.", 404);
  if (!z.uuid().safeParse(id).success) return missing();
  const db = await getDb();
  const [file] = await db.query<{ resume_path: string; resume_mime: string }>(
    "select resume_path, resume_mime from applications where id = $1", [id],
  );
  if (!file) return missing();
  try {
    const resume = await readResume(file.resume_path, file.resume_mime);
    // Every paragraph ends with an empty line, which would double the length of a resume.
    return resume.kind === "text" ? answer(resume.text.replaceAll("\n\n", "\n")) : answer("This file is a PDF.", 415);
  } catch (error) {
    if (error instanceof ScreeningError) return answer(error.message, 422);
    console.error(`Could not read the resume of ${id}: ${error instanceof Error ? error.message : error}`);
    return missing();
  }
}
