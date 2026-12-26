import { readContact } from "@/features/portal/contact";
import { withResume } from "@/features/portal/resume-help";

export const maxDuration = 60;

export const POST = (request: Request) => withResume(request, readContact);
