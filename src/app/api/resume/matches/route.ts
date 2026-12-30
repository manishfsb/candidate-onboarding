import { openJobDetails } from "@/features/portal/jobs";
import { placesOf } from "@/features/portal/places";
import { readForm } from "@/features/portal/read-form";
import { matchRoles, ResumeFacts } from "@/features/portal/role-matches";

export const maxDuration = 60;

const parse = (text: FormDataEntryValue | null) => {
  try {
    return ResumeFacts.safeParse(JSON.parse(String(text))).data;
  } catch {
    return undefined;
  }
};

/** Compares facts from `/api/resume/facts` with the open roles in one place, or everywhere. Nothing is saved. */
export async function POST(request: Request) {
  const form = await readForm(request, "compare");
  if (form instanceof Response) return form;
  const facts = parse(form.get("facts"));
  if (!facts) return Response.json({}, { status: 400 });
  const place = form.get("place");
  try {
    const jobs = await openJobDetails();
    // Before the comparison, so that roles elsewhere do not take the places of roles the person wants.
    return Response.json(await matchRoles(facts, place ? jobs.filter((job) => placesOf(job.location).includes(String(place))) : jobs));
  } catch (error) {
    // The message may quote the resume, so only the kind of error is logged.
    console.error("Comparing roles failed", error instanceof Error ? error.constructor.name : "unknown");
    return Response.json({}, { status: 503 });
  }
}
