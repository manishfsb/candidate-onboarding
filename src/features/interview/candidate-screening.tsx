import { ViewerTimeZone } from "@/features/dashboard/local-time";
import { BackgroundPanel } from "@/features/dashboard/panel";
import { ScreeningPanel } from "@/features/screening/panel";
import type { Interview } from "@/features/scheduling/store";
import { getDb } from "@/lib/db";
import { ScreeningDialog } from "./screening-dialog";

/** What the recruiter sees about the resume, for the interviewer. Nothing from other interviews is in here. */
export async function CandidateScreening({ interview: i }: { interview: Interview }) {
  const [file] = await (await getDb()).query<{ resume_mime: string }>("select resume_mime from applications where id = $1", [i.application_id]);
  return (
    <ScreeningDialog name={i.candidate_name} file={`/interview/feedback/${i.interviewer_token}/resume`} isPdf={file?.resume_mime === "application/pdf"}>
      <ViewerTimeZone>
        <ScreeningPanel applicationId={i.application_id} readOnly />
        <BackgroundPanel applicationId={i.application_id} />
      </ViewerTimeZone>
    </ScreeningDialog>
  );
}
