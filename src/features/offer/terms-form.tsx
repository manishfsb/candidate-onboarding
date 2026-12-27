import { offerConfig, today } from "./config";
import { OfferForm } from "./form";
import { payNote, suggest, type JobPost } from "./job-post";
import type { LetterTerms } from "./letter";
import s from "./offer.module.css";

/** Used by the recruiter on the profile and by the hiring manager on their link. */
export function TermsForm({ terms, title, post, action, label }: {
  terms?: Partial<LetterTerms>; title: string; post: JobPost; action: (data: FormData) => Promise<string>; label: string;
}) {
  const { maxNameLength, maxTermLength, maxSalary } = offerConfig;
  // A new form starts from the job post. An edit starts from the saved draft.
  const start: Partial<LetterTerms> = { ...suggest(post), ...terms };
  return <OfferForm action={action} intent="draft" label={label} busy="Preparing the letter…">
    <div className={s.fields}>
      <label>Confirmed job title<input name="job_title" required maxLength={maxNameLength} defaultValue={start.job_title ?? title}/></label>
      <label>Start date <span>(today or later, UTC)</span><input name="start_date" type="date" required min={today()} defaultValue={start.start_date}/></label>
      <div className={s.pay}>
        <label>Base pay<input name="base_salary" required type="number" inputMode="decimal" min="0.01" max={maxSalary} step="0.01" defaultValue={start.base_salary}/></label>
        <label>Per<select name="pay_period" defaultValue={start.pay_period}>
          <option value="year">Year</option><option value="hour">Hour</option>
        </select></label>
        <label>Currency<select name="currency" required defaultValue={start.currency ?? ""}>
          <option value="" disabled>Choose</option>
          {Intl.supportedValuesOf("currency").map(code => <option key={code}>{code}</option>)}
        </select></label>
        <p className={s.muted}>{payNote(post)}</p>
      </div>
      <label>Compensation structure<textarea name="compensation_structure" rows={3} required maxLength={maxTermLength} placeholder="e.g. Paid twice a month." defaultValue={start.compensation_structure}/></label>
      <label>Work location<input name="work_location" required maxLength={maxNameLength} placeholder={post.location ? undefined : `Choose one: ${post.locationHint}`} defaultValue={start.work_location}/></label>
      <label>Employment rules<select name="region" required defaultValue={start.region ?? ""}>
        <option value="" disabled>Choose</option>
        <option value="us">United States: at-will and Form I-9</option>
        <option value="other">Another country: local labor law</option>
      </select></label>
      <label>Reporting manager<input name="manager_name" required maxLength={maxNameLength} defaultValue={start.manager_name}/></label>
      <label>Manager email<input name="manager_email" type="email" required defaultValue={start.manager_email}/></label>
      <label>Bonus <span>(optional)</span><textarea name="bonus" rows={3} maxLength={maxTermLength} defaultValue={start.bonus}/></label>
      <label>Equity <span>({post.equity ? "our usual wording, because the job post offers it" : "not clearly offered in the job post"})</span><textarea name="equity" rows={3} maxLength={maxTermLength} defaultValue={start.equity}/>
        {post.equity && <span>From the job post: “{post.equity}”</span>}</label>
    </div>
    <label>Custom terms or conditions <span>(optional)</span>
      <textarea name="custom_terms" rows={3} maxLength={maxTermLength} defaultValue={start.custom_terms}/>
    </label>
    <p className={s.muted}>You will see the finished letter next. Nothing goes to the candidate yet.</p>
  </OfferForm>;
}
