import { readStoredFile } from "@/lib/adapters/storage";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";

export const noResume = () => new Response("This resume is missing or unavailable. Please try again later.", {
  status: 404, headers: { "Cache-Control": "private, no-store" },
});

/** The candidate's file. Check first that this person may see it. */
export async function resumeFile(db: Db, applicationId: string): Promise<Response> {
  const [file] = await db.query<{ resume_path: string; resume_mime: string }>(
    "select resume_path, resume_mime from applications where id = $1", [applicationId],
  );
  if (!file || !Object.hasOwn(config.resume.types, file.resume_mime)) return noResume();
  const extension = config.resume.types[file.resume_mime];
  const bytes = await readStoredFile(file.resume_path).catch(() => null);
  if (!bytes?.length) return noResume();

  // Browsers show a PDF in the tab. They cannot show Word files, so those are saved.
  const disposition = extension === "pdf" ? "inline" : "attachment";
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.resume_mime,
      "Content-Disposition": `${disposition}; filename="resume-${applicationId}.${extension}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
