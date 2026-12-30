import { z } from "zod";
import { completeLink, profileAddress } from "@/lib/profile-links";

const link = z.string().trim().max(2048).refine((value) => {
  if (!/^https?:\/\/[^\s\\\p{Cc}]+$/iu.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && /^[^.]+(?:\.[^.]+)+$/.test(url.hostname);
});

/** Digits with the usual separators and an optional extension. The longest international number has 15 digits. */
const phone = z.string().trim().max(40).refine((value) => {
  const number = /^(\+?[\d\s().\-/]+?)(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/i.exec(value)?.[1] ?? "";
  const digits = number.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
});

/** The rules for the application form. Details read from a resume must pass them too. */
export const fields = z.object({
  fullName: z.string().trim().min(1).max(150).regex(/^[^\p{Cc}]+$/u),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z.union([z.string().trim().length(0), phone]).optional(),
  // People often type only a username, or leave out "https://".
  linkedin: z.string().transform((value) => completeLink("linkedin", value)).pipe(link)
    .transform((value) => profileAddress("linkedin", value)).pipe(z.string()),
  portfolio: z.string().transform((value) => completeLink("github", value))
    .pipe(z.union([z.string().length(0), link])).optional(),
  jobId: z.uuid(),
  requiresSponsorship: z.enum(["yes", "no"]).transform((answer) => answer === "yes"),
});
