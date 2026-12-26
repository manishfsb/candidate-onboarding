import { z } from "zod";
import { readStoredFile } from "@/lib/adapters/storage";
import { isAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db";

function missing() {
  return new Response("This resume is missing or unavailable. Please try again later.", {
    status: 404, headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdmin(request.headers.get("authorization"))) {
    return new Response("Sign in to view resumes.", { status: 401 });
  }

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return missing();
  const db = await getDb();
  const [file] = await db.query<{ resume_path: string; resume_mime: string }>(
    "select resume_path, resume_mime from applications where id = $1", [id],
  );
  if (!file || !Object.hasOwn(config.resume.types, file.resume_mime)) return missing();
  const extension = config.resume.types[file.resume_mime];
  const bytes = await readStoredFile(file.resume_path).catch(() => null);
  if (!bytes?.length) return missing();

  // Browsers show a PDF in the tab. They cannot show Word files, so those are saved.
  const disposition = extension === "pdf" ? "inline" : "attachment";
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.resume_mime,
      "Content-Disposition": `${disposition}; filename="resume-${id}.${extension}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
