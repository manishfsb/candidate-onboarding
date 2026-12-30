import { ScreeningError } from "@/features/screening/errors";
import { parseResume, type Resume } from "@/features/screening/resume";
import { NotAResume } from "./contact";
import { readForm } from "./read-form";
import { readResume } from "./resume";

/**
 * Runs one of the two helpers that read a resume before an application exists. Nothing is saved, and
 * a failure only means that the visitor continues by hand.
 */
export async function withResume<T>(request: Request, read: (resume: Resume, form: FormData) => Promise<T>): Promise<Response> {
  const form = await readForm(request, "read");
  if (form instanceof Response) return form;
  const refuse = (status: number, resume: string) => Response.json({ errors: { resume } }, { status });

  const file = await readResume(form.get("resume"));
  if (typeof file === "string") return refuse(422, file);
  try {
    return Response.json(await read(await parseResume(file.bytes, file.mime), form));
  } catch (error) {
    if (error instanceof NotAResume) return refuse(422, "This file doesn’t look like a résumé.");
    if (error instanceof ScreeningError) return refuse(422, "We couldn’t read this file. It may be too long, or have no readable text.");
    // The message may quote the resume, so only the kind of error is logged.
    console.error("Reading a resume failed", error instanceof Error ? error.constructor.name : "unknown");
    return refuse(503, "We can’t read résumés right now.");
  }
}
