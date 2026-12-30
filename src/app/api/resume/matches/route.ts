import { openJobDetails } from "@/features/portal/jobs";
import { placesOf } from "@/features/portal/places";
import { withResume } from "@/features/portal/resume-help";
import { matchRoles } from "@/features/portal/role-matches";

export const maxDuration = 60;

export const POST = (request: Request) => withResume(request, async (resume, form) => {
  const jobs = await openJobDetails();
  const place = form.get("place");
  // Before the comparison, so that roles elsewhere do not take the places of roles the person wants.
  return matchRoles(resume, place ? jobs.filter((job) => placesOf(job.location).includes(String(place))) : jobs);
});
