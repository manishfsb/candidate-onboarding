import { splitRequirements } from "@/lib/nice-to-have";
import { portalDisplay } from "./display-config";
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

/** Keep the source wording, but give each part of a published job one home in the tabs. */
export function roleSections(job: Shown & Pick<Job, "id">, highlightCount: number) {
  const overview: Section[] = [];
  const requirements: Section[] = [];
  const benefits: Section[] = [];
  const company: Section[] = [];
  let pay = job.pay;
  let wageSentence: string | undefined;
  const sections = jobSections(job);
  const sourceDuties = sections.flatMap(s => s.field === "responsibilities" ? s.bullets ?? [] : []);
  const sameDuties = sourceDuties.length === job.responsibilities.length
    && sourceDuties.every((text, i) => job.responsibilities[i] === text);
  const operator = !!job.posting && sameDuties && job.id === portalDisplay.operator.id;
  const dutiesShown = operator ? 0 : highlightCount;
  const cards = job.responsibilities.slice(0, dutiesShown).map(text => ({ title: "", text }));
  const remainingCount = Math.max(0, job.responsibilities.length - dutiesShown);
  let skip = dutiesShown;

  for (const section of sections) {
    const { heading = "", field, part, bullets } = section;
    if (part === "responsibilities" || part === "pay") continue;
    if (field === "responsibilities") {
      // Use the original groups only while they still match the current job.
      if (!sameDuties) continue;
      const remaining = bullets?.slice(skip);
      // If every bullet in a group is already on a card, keep the group label there too.
      if (bullets?.length && !remaining?.length) {
        cards[dutiesShown - skip].title = section.paragraphs?.[0] ?? heading;
      }
      skip = Math.max(0, skip - (bullets?.length ?? 0));
      if (remaining?.length) overview.push({ ...section, bullets: remaining });
      continue;
    }
    if (field === "requirements" || part === "requirements" || part === "nice_to_have"
      || /^(how to apply|what will not help you here)$/i.test(heading)) {
      requirements.push(section);
      continue;
    }
    if (heading === "About Niural" || part === "why_niural") {
      company.push(section);
      continue;
    }
    if (/^what we offer$/i.test(heading)) {
      benefits.push(section);
      continue;
    }

    const paragraphs: string[] = [];
    for (const text of section.paragraphs ?? []) {
      if (/^(#ZR|#LI-DNP|--+)$/.test(text)) continue;
      if (text.startsWith("Niural AI is an equal opportunity employer")) {
        company.push({ paragraphs: [text] });
      } else if (heading === "Compensation") {
        pay ||= text;
      } else if (text.startsWith("The base wage range ")) {
        // The Product Manager post gives the annual range in prose alongside its office schedule.
        wageSentence = text;
        pay ||= text.match(/\$[\d,.]+ - \$[\d,.]+ per year/)?.[0] ?? text;
      } else if (/^why (join )?niural/i.test(heading) && text.includes("We offer ")) {
        const start = text.indexOf("We offer ");
        if (start) paragraphs.push(text.slice(0, start).trim());
        benefits.push({ paragraphs: [text.slice(start)] });
      } else {
        paragraphs.push(text);
      }
    }
    // Ignore empty group labels. A schedule can be written entirely in a heading.
    if (!paragraphs.length && !bullets?.length && !/^working (schedule|shift)/i.test(heading)) continue;
    const destination = /^why (join )?niural/i.test(heading) ? company : overview;
    destination.push({ ...section, paragraphs });
  }

  if (job.posting && !sameDuties && job.responsibilities.length > dutiesShown) {
    overview.push({ heading: "Responsibilities", field: "responsibilities", bullets: job.responsibilities.slice(dutiesShown) });
  }
  if (!company.some(s => s.heading === "About Niural")) {
    company.unshift({ part: "about", heading: "About Niural", paragraphs: [ABOUT_NIURAL] });
  }
  const highlights = operator ? portalDisplay.operator.highlights : cards;
  return { operator, highlights, overview, remainingCount, requirements, benefits, company, pay, wageSentence };
}
