import { z } from "zod";

/** Shapes passed between phases and stored as jsonb. AI output is checked against these. */

export const ScreeningResult = z.object({
  skills: z.array(z.string()),
  years_experience: z.number(),
  education: z.array(z.string()),
  employers: z.array(z.string()),
  achievements: z.array(z.string()),
  score: z.number().int().min(0).max(100),
  strengths: z.array(z.string()),
  gaps: z.array(z.string()),
  rationale: z.string(),
});
export type ScreeningResult = z.infer<typeof ScreeningResult>;

/** If a section of a LinkedIn page agrees with the resume. Many pages hide it from people who are not signed in. */
export const SectionCheck = z.enum(["agrees", "differs", "not_visible"]);

export const ResearchResult = z.object({
  profiles: z.array(
    z.object({
      platform: z.enum(["linkedin", "x", "github", "portfolio"]),
      url: z.string().nullable(),
      confidence: z.enum(["high", "medium", "low", "no_match"]),
      match_reason: z.string(),
      findings: z.array(z.string()),
      /** LinkedIn only. Missing on older research. */
      sections: z.object({ experience: SectionCheck, education: SectionCheck }).optional(),
    }),
  ),
  discrepancies: z.array(
    z.object({
      resume_says: z.string(),
      online_says: z.string(),
      source_url: z.string(),
      severity: z.enum(["minor", "major"]),
    }),
  ),
  brief: z.string(),
});
export type ResearchResult = z.infer<typeof ResearchResult>;

export const TranscriptAnalysis = z.object({
  /** What the interviewer planned to ask, not every requirement of the job. */
  topics: z.array(
    z.object({
      topic: z.string(),
      evidence: z.enum(["strong", "some", "none", "not_asked"]),
      quote: z.string().nullable(),
    }),
  ),
  open_questions: z.array(z.string()),
});
export type TranscriptAnalysis = z.infer<typeof TranscriptAnalysis>;

export const BiasCheck = z.object({
  flags: z.array(z.object({ quote: z.string(), concern: z.string(), suggestion: z.string() })),
  summary: z.string(),
});
export type BiasCheck = z.infer<typeof BiasCheck>;

export const OfferTerms = z.object({
  job_title: z.string().trim().min(1),
  start_date: z.iso.date(),
  base_salary: z.number().positive(),
  currency: z.string().length(3),
  compensation_structure: z.string().trim().min(1),
  bonus: z.string().trim().optional(),
  equity: z.string().trim().optional(),
  manager_name: z.string().trim().min(1),
  manager_email: z.email(),
  custom_terms: z.string().trim().optional(),
});
export type OfferTerms = z.infer<typeof OfferTerms>;
