import { openJobDetails } from "@/features/portal/jobs";
import { withResume } from "@/features/portal/resume-help";
import { matchRoles } from "@/features/portal/role-matches";

export const maxDuration = 60;

export const POST = (request: Request) => withResume(request, async (resume) => matchRoles(resume, await openJobDetails()));
