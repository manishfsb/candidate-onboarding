import { splitRequirements } from "@/lib/nice-to-have";
import type { Job, OriginalPost } from "./jobs";
import { ABOUT_NIURAL } from "./niural";

export interface Section {
  /** Original listings group duties and qualifications under a variety of headings. */
  field?: "responsibilities" | "requirements";
  /** The part of the job that the section shows. Niural's own posts do not have it. */
  part?: "about" | "responsibilities" | "requirements" | "nice_to_have" | "why_niural" | "pay";
  heading?: string;
  paragraphs?: string[];
  bullets?: string[];
}

type Shown = Pick<Job, "responsibilities" | "requirements" | "pay" | "why_niural"> & { posting?: OriginalPost };

/** What a job post shows below its summary. Niural's own posts keep their original sections. */
export function jobSections(job: Shown): Section[] {
  if (job.posting) return job.posting.sections;
  const { requirements, niceToHave } = splitRequirements(job.requirements);
  const why = (job.why_niural ?? "").split(/\r?\n/).map((text) => text.trim()).filter(Boolean);
  const sections: Section[] = [
    { part: "about", heading: "About Niural", paragraphs: [ABOUT_NIURAL] },
    { part: "responsibilities", heading: "Responsibilities", bullets: job.responsibilities },
    { part: "requirements", heading: "Requirements", bullets: requirements },
    { part: "nice_to_have", heading: "Nice to have", bullets: niceToHave },
    { part: "why_niural", heading: "Why Niural", paragraphs: why },
    { part: "pay", heading: "Compensation", paragraphs: job.pay ? [job.pay] : [] },
  ];
  return sections.filter(({ paragraphs, bullets }) => (paragraphs ?? bullets)!.length);
}
