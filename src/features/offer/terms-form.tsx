import { offerConfig, today } from "./config";
import { payNote, suggest, type JobPost } from "./job-post";
import { BLANKS, FIELDS, wording, type LetterTerms } from "./letter";
import { LetterEditor, type Values } from "./letter-editor";

/** The letter with its changeable parts as fields. Used by the recruiter on the profile and by the hiring manager on their link. */
export function TermsForm({ terms, candidate, title, post, action, label }: {
  terms?: Partial<LetterTerms>; candidate: string; title: string; post: JobPost; action: (data: FormData) => Promise<string>; label: string;
}) {
  const { maxNameLength, maxTermLength } = offerConfig;
  // A new letter starts from the job post. An edit starts from the saved draft.
  const known: Record<string, unknown> = { job_title: title, ...suggest(post), ...terms };
  const start = Object.fromEntries([...FIELDS, "region"].map(key => [key, String(known[key] ?? "")])) as Values;
  return <LetterEditor start={start} candidate={candidate} blocks={{ us: wording(BLANKS, "us"), other: wording(BLANKS, "other") }}
    today={today()} currencies={Intl.supportedValuesOf("currency")} maxName={maxNameLength} maxTerm={maxTermLength}
    locationHint={post.location ? "" : post.locationHint} payNote={payNote(post)} equity={post.equity} action={action} label={label}/>;
}
