import { z } from "zod";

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
  linkedin: link.refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return /(^|\.)linkedin\.com$/.test(url.hostname) && /^\/in\/[^/]+\/?$/.test(url.pathname);
  }),
  portfolio: z.union([z.string().trim().length(0), link]).optional(),
  jobId: z.uuid(),
});
