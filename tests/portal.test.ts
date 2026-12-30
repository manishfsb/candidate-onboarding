import { crc32, deflateRawSync } from "node:zlib";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import CareersPage from "@/app/careers/page";
import PrivacyPage from "@/app/privacy/page";
import JobPage, { generateMetadata } from "@/app/jobs/[slug]/page";
import ApplyPage from "@/app/jobs/[slug]/apply/page";
import CandidatesPage from "@/app/admin/candidates/page";
import { POST } from "@/app/api/applications/route";
import { confirmationEmail } from "@/features/portal/confirmation-email";
import { JobPost } from "@/features/portal/job-post";
import { findJob, openJobs } from "@/features/portal/jobs";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import { readResume } from "@/features/portal/resume";
import { submissionLimits } from "@/features/portal/submission-limits";
import { config } from "@/lib/config";
import { migrate, openLocal, type Db } from "@/lib/db";
import { seed } from "@/lib/db/seed";
import { OPTIONAL_PREFIX } from "@/lib/nice-to-have";
import { simplePdf } from "@/lib/db/simple-pdf";
import { buildEmail } from "@/lib/adapters/messages";
import { letterheadPngs, withLetterhead } from "@/lib/letterhead";
import { saveFile } from "@/lib/adapters/storage";
import { startScreening } from "@/lib/start-screening";
import { seedDemo } from "./helpers/demo";

const after = vi.hoisted(() => vi.fn<(work: () => Promise<void>) => void>());
// The job board loads its data again when someone comes back to it, which needs a router.
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh() {} }) }));
vi.mock("next/server", () => ({ after }));
vi.mock("@/lib/adapters/storage", () => ({ saveFile: vi.fn(), prepareStorage: vi.fn() }));
vi.mock("@/lib/start-screening", () => ({ startScreening: vi.fn() }));

let db: Db;
const google = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"];
beforeAll(async () => {
  for (const key of [...google, "DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
  await seedDemo(db);
  (globalThis as unknown as { __db: Promise<Db> }).__db = Promise.resolve(db);
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  for (const key of google) vi.stubEnv(key, "");
});

const legacyOperator = "00000000-0000-4000-8000-000000000011";
const operator = "15999e46-8149-4ef0-aff7-f25b184af33d";
const engineer = "7c129ae1-2a44-428e-a9ad-a175cec440fa";
const pdf = simplePdf(["Taylor Example", "Built payroll tools."]);
const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const file = (bytes = pdf, name = "resume.pdf", type = "application/pdf") =>
  new File([new Uint8Array(bytes)], name, { type });

// A small deflated Word package, built in memory so the tests need no office software.
function docx(document = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Taylor</w:t></w:r></w:p></w:body></w:document>') {
  const files = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="${docxMime}.main+xml"/></Types>`,
    "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml": document,
  };
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, xml] of Object.entries(files)) {
    const compressed = deflateRawSync(xml);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(xml), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(Buffer.byteLength(xml), 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    parts.push(header, Buffer.from(name), compressed);
    directory.push(entry, Buffer.from(name));
    offset += header.length + name.length + compressed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

function post(changes: Record<string, string | string[] | File | null> = {}, headers?: HeadersInit) {
  const body = new FormData();
  const data = {
    fullName: " Taylor Example ", email: " Taylor.Example@EXAMPLE.com ",
    linkedin: "https://www.linkedin.com/in/taylor-example", portfolio: "",
    jobId: operator, resume: file(), requiresSponsorship: "no", ...changes,
  };
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) value.forEach((item) => body.append(key, item));
    else if (value !== null) body.set(key, value);
  }
  return POST(new Request("http://localhost/api/applications", { method: "POST", body, headers }));
}

const pageProps = (slug: string) => ({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });

const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");

describe("job snapshot", () => {
  it("has 33 open roles before the first portal visit and only reads jobs on page loads", async () => {
    expect(await db.query("select id from jobs where status = 'open'")).toHaveLength(33);
    const queries = vi.spyOn(db, "query");
    const transactions = vi.spyOn(db, "tx");
    await openJobs();
    await findJob("ai-product-operator-new-york-city");
    expect(transactions).not.toHaveBeenCalled();
    for (const [sql] of queries.mock.calls) expect(sql).toMatch(/^\s*select /i);
  });

  it("preserves fictional applicants and does not reopen roles on repeat setup", async () => {
    const originalRows = await db.query("select id, candidate_id, job_id from applications order by id");
    expect(originalRows).toHaveLength(10);
    expect(await db.query("select id from candidates where email not like '%@example.com'")).toEqual([]);
    expect(await db.query("select status from jobs where id = $1", [legacyOperator])).toEqual([{ status: "closed" }]);
    await db.query("update jobs set status = 'paused' where id = $1", [operator]);
    try {
      expect(await seed(db)).toBe(false);
      expect(await openJobs()).toHaveLength(32);
      expect(await db.query("select id, candidate_id, job_id from applications order by id")).toEqual(originalRows);
      expect((await findJob("ai-product-operator-new-york-city")).status).toBe("paused");
      expect((await post()).status).toBe(409);
      expect((await post({ jobId: legacyOperator })).status).toBe(409);
    } finally {
      await db.query("update jobs set status = 'open' where id = $1", [operator]);
    }
  });

  it("matches the exact 33 postings, including secondary locations and remote roles", async () => {
    const jobs = await openJobs();
    expect(new Set(jobs.map((job) => job.id))).toEqual(new Set(snapshot.jobs.map((row) => row.id)));
    expect(new Set(jobs.map((job) => job.slug)).size).toBe(33);
    expect(jobs.filter((job) => job.locations.length === 2)).toHaveLength(3);
    expect(jobs.filter((job) => job.location.endsWith("(Remote)"))).toHaveLength(3);
    for (const [place, count] of Object.entries({ Nepal: 16, India: 5, "San Francisco": 4, "New York City": 8 })) {
      expect(jobs.filter((job) => job.locations[0] === place)).toHaveLength(count);
    }
  });

  it("keeps both Account Executive postings independently selectable", async () => {
    const html = renderToStaticMarkup(await ApplyPage(pageProps("account-executive-san-francisco")));
    expect(html.match(/<option /g)).toHaveLength(33);
    expect(html).toMatch(/selected="">Account Executive - San Francisco/);
    expect(html).toContain(">Account Executive - New York City");
  });
});

describe("public pages", () => {
  it("explains how applicant data is used, and links to it from the careers page", async () => {
    expect(renderToStaticMarkup(await CareersPage())).toContain('href="/privacy"');
    const page = renderToStaticMarkup(PrivacyPage());
    expect(page).toMatch(/not Niural.*official careers site/);
    expect(page).toMatch(/Claude[\s\S]*AI does not reject applicants/);
    // The repository and the site are public.
    expect(page).not.toMatch(/@gmail\.com/);
  });

  it("lists all open jobs with links to the full descriptions and application pages", async () => {
    const jobs = await openJobs();
    expect(new Set(jobs.map((job) => job.title)).size).toBe(31);
    const home = renderToStaticMarkup(await CareersPage());
    expect(home).not.toContain('href="/jobs/product-designer"');
    expect(home).toContain('href="/jobs/product-designer-nepal"');
    expect(home).not.toContain("Backend Engineer, Payroll");
    for (const listing of jobs) {
      const job = await findJob(listing.slug);
      const detail = renderToStaticMarkup(await JobPage(pageProps(job.slug)));
      expect((await generateMetadata(pageProps(job.slug))).title).toContain(job.title);
      expect(home).toContain(`href="/jobs/${job.slug}"`);
      expect(detail).toContain(`href="/jobs/${job.slug}/apply"`);
      for (const text of [job.title, job.team, job.location, job.experience_level]) {
        expect(home).toContain(escapeText(text));
        expect(detail).toContain(escapeText(text));
      }
      const source = snapshot.jobs.find((item) => item.id === job.id)!;
      expect(detail).toContain(source.sourceUrl);
      expect(detail).not.toContain("Full job description");
      const panels = detail.split('role="tabpanel"').slice(1);
      const [overview, qualifications] = panels;
      const benefits = panels.length === 4 ? panels[2] : "";
      const company = panels.at(-1)!;
      expect(overview).toContain(escapeText(job.summary));
      expect(company).toContain("About Niural");
      expect(overview).toContain(job.id === operator ? "Role details and all 22 duties" : `Role details and ${job.responsibilities.length - 4} more duties`);
      let previous = 0;
      for (const duty of job.responsibilities) {
        const line = `>${escapeText(duty)}<`;
        const at = overview.indexOf(line, previous);
        expect(at, job.slug).toBeGreaterThanOrEqual(previous);
        previous = at + line.length;
        expect(detail.split(line).length - 1, job.slug).toBe(1);
      }
      // Preserve the original wording inside its tab. Omit tracking tags and divider lines.
      for (const section of source.sections) {
        const heading = section.heading ?? "";
        const merged = ["compensation", "what we offer"].includes(heading.toLowerCase());
        if (heading && !merged && (section.paragraphs?.length || section.bullets?.length)) {
          const content = section.field === "requirements" ? qualifications : detail;
          // The main "What you'll do" heading uses a typographic apostrophe.
          expect(content.toLowerCase().replaceAll("’", "&#x27;"), job.slug).toContain(escapeText(heading).toLowerCase());
        }
        for (const line of [...section.paragraphs ?? [], ...section.bullets ?? []]) {
          if (/^(#ZR|#LI-DNP|--+)$/.test(line)) continue;
          if (line.includes("We offer ") && section.heading === "Why Niural") {
            const [intro, offer] = line.split("We offer ");
            expect(company).toContain(escapeText(intro.trim()));
            expect(benefits).toContain(escapeText("We offer " + offer));
            expect(company).not.toContain(escapeText(offer));
            continue;
          }
          const panel = section.field === "requirements" || ["How to Apply", "What will not help you here"].includes(heading) ? qualifications
            : line.includes("equal opportunity employer") || heading.includes("Niural") ? company
            : merged || line.includes("base wage range") ? benefits
            : overview;
          expect(panel, job.slug).toContain(escapeText(line));
        }
      }
      expect(job.responsibilities.length).toBeGreaterThan(0);
      expect(job.requirements.length).toBeGreaterThan(0);
      const requirements = job.requirements.map((text) => text.replace(OPTIONAL_PREFIX, ""));
      previous = 0;
      for (const text of requirements) {
        const at = qualifications.indexOf(escapeText(text), previous);
        expect(at, job.slug).toBeGreaterThanOrEqual(previous);
        previous = at + escapeText(text).length;
      }
      if (job.slug === "product-manager-new-york-city") {
        expect(detail.split("</header>")[0]).toContain("$110,000.00 - $140,000.00 per year");
        expect(overview).toContain("<h3>Strategy and Roadmap</h3>");
        expect(overview).toContain("<h3>Discovery and Requirements</h3>");
        expect(overview).toContain("office five days a week");
      }
      if (job.title === "Content Marketing Coordinator") expect(overview).toContain("Working Schedule: 4 PM - 12 AM");
    }
  });

  it("replaces the original highlights and duties when a recruiter edits the role", async () => {
    const original = await findJob("ai-product-operator-new-york-city");
    const responsibilities = ["Test APIs", "Review alerts", "Build reports", "Define goals", "Plan releases"];
    const job = { ...original, responsibilities };
    const html = renderToStaticMarkup(JobPost({ job, apply: "Apply now" }));
    const [cards, more] = html.split("<details");
    expect(html).not.toContain("Internal apps");
    expect(html).not.toContain(escapeText(original.responsibilities[0]));
    expect(more).toContain("Role details and 1 more duty");
    for (const [i, duty] of responsibilities.entries()) {
      expect(i < 4 ? cards : more).toContain(duty);
      expect(html.split(duty)).toHaveLength(2);
    }
  });

  it("keeps recruiter-written duties visible once and skips an empty benefits tab", () => {
    const job = {
      id: "draft", slug: "payroll-tester", title: "Payroll Tester", team: "Operations", location: "Remote",
      experience_level: "2 years", summary: "Check payroll.", pay: null, why_niural: "Health coverage",
      responsibilities: ["Check invoices", "Confirm totals", "Log changes", "Test reports", "Review exports"],
      requirements: ["SQL", "Nice to have: Python"],
    };
    const html = renderToStaticMarkup(JobPost({ job, apply: "Apply now" }));
    expect(html).not.toContain(">Benefits</button>");
    expect(html).not.toContain("<details");
    for (const duty of job.responsibilities) expect(html.split(duty)).toHaveLength(2);
    expect(html).toContain("Health coverage");
    expect(html).toContain("Nice to have");
  });

  it("preselects the chosen role and offers all open roles and labeled fields", async () => {
    const html = renderToStaticMarkup(await ApplyPage(pageProps("software-engineer-ii-backend-nepal")));
    for (const name of ["fullName", "email", "phone", "linkedin", "portfolio", "jobId", "resume"]) {
      expect(html).toContain(`for="${name}"`);
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).toMatch(/<option[^>]+selected[^>]*>Software Engineer II - Backend/);
    expect(html).toContain("AI Product Operator");
    expect(html).not.toContain("00000000-0000-4000-8000-000000000014");
    expect(html).toContain("Product Designer - Nepal");
    expect(html).toContain('accept=".pdf,.docx"');
    expect(html).toContain("Autofill from resume");
    expect(html).not.toContain("View role description");
    expect(html).toContain('href="/careers"');
    expect(html).not.toContain("Demo application");
    expect(html).toContain("Will you now or in the future require sponsorship?");
    expect(html).not.toContain("H-1B");
    expect(html.match(/<input[^>]*name="requiresSponsorship"[^>]*>/g)).toHaveLength(2);
    expect(html).not.toContain("checked=");
    const us = renderToStaticMarkup(await ApplyPage(pageProps("ai-product-operator-new-york-city")));
    expect(us).toContain("H-1B and O-1");
  });

  it("handles paused and unknown job links", async () => {
    for (const page of [JobPage, ApplyPage]) {
      const html = renderToStaticMarkup(await page(pageProps("product-designer")));
      expect(html).toContain("paused");
      expect(html).not.toContain("<form");
      await expect(page(pageProps("unknown"))).rejects.toThrow(/404/);
    }
  });

  it("shows a clear empty state when there are no openings", async () => {
    const changed = await db.query<{ id: string }>("update jobs set status = 'closed' where status = 'open' returning id");
    try {
      const html = renderToStaticMarkup(await CareersPage());
      expect(html).toContain("no open roles");
      expect(html).not.toContain("Filter by team");
    } finally {
      await db.query("update jobs set status = 'open' where id = any($1::uuid[])", [changed.map((row) => row.id)]);
    }
  });
});

describe("server validation", () => {
  it("rejects conflicting answers to the sponsorship question", async () => {
    const response = await post({ requiresSponsorship: ["yes", "no"] });
    expect(response.status).toBe(422);
    expect((await response.json()).errors.requiresSponsorship).toMatch(/Yes or No/);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it.each([null, "", "false", "unsure"])("requires an explicit yes or no for sponsorship, received %s", async (requiresSponsorship) => {
    const response = await post({ requiresSponsorship });
    expect(response.status).toBe(422);
    expect((await response.json()).errors.requiresSponsorship).toMatch(/Yes or No/);
    expect(saveFile).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("returns all missing fields together and allows an omitted portfolio", async () => {
    const response = await post({ fullName: " ", email: null, jobId: null, portfolio: null, linkedin: null, resume: null });
    expect(response.status).toBe(422);
    expect(Object.keys((await response.json()).errors).sort()).toEqual(["email", "fullName", "jobId", "linkedin", "resume"]);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it.each([
    ["email", "bad-address"], ["email", "a@example.com\r\nBcc:x@example.com"],
    ["linkedin", "https://linkedin.com.example.com/in/taylor"], ["linkedin", "https://linkedin.com/"],
    ["linkedin", "not a url"], ["linkedin", "none"], ["linkedin", "linkedin.com/company/niural"], ["linkedin", "a@example.com"], ["portfolio", "n/a"], ["portfolio", "not a url"], ["portfolio", "javascript:alert(1)"], ["portfolio", "https://x:y@example.com"],
    ["portfolio", "https://example.com/x\0y"], ["portfolio", "https://."],
    ["phone", "call me"], ["phone", "123"], ["phone", "+1 555 010 0199\nx"], ["phone", "1234567890123456"],
    ["fullName", "x\0y"], ["jobId", "not-a-uuid"],
  ])("rejects invalid %s (%s)", async (key, value) => {
    const response = await post({ [key]: value });
    expect(response.status).toBe(422);
    expect((await response.json()).errors[key]).toBeTruthy();
    expect(saveFile).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it.each([
    ["taylor-example", "manishfsb", "https://github.com/manishfsb"],
    ["@taylor-example", "@manishfsb", "https://github.com/manishfsb"],
    [" in/taylor-example/ ", "github.com/manishfsb/", "https://github.com/manishfsb/"],
    ["linkedin.com/in/taylor-example", "taylor.example.com/work", "https://taylor.example.com/work"],
    ["http://np.linkedin.com/in/taylor-example/en?trk=x", " https://taylor.example.com ", "https://taylor.example.com"],
  ])("completes the links typed as %s and %s", async (linkedin, portfolio, saved) => {
    const response = await post({ email: `links-${linkedin.length}-${portfolio.length}@example.com`, linkedin, portfolio });
    expect(response.status).toBe(201);
    const [row] = await db.query(
      "select a.linkedin_url, a.portfolio_url from applications a join candidates c on c.id = a.candidate_id where c.email = $1",
      [`links-${linkedin.length}-${portfolio.length}@example.com`],
    );
    expect(row).toEqual({ linkedin_url: "https://www.linkedin.com/in/taylor-example", portfolio_url: saved });
  });

  it.each([
    ["text", file(Buffer.from("hello"), "resume.txt", "text/plain")],
    ["conflicting MIME", file(pdf, "resume.pdf", "image/jpeg")],
    ["empty resume", file(Buffer.alloc(0))],
    ["fake PDF", file(Buffer.from("%PDF-1.4\nhello\n%%EOF"))],
    ["truncated PDF", file(pdf.subarray(0, -50))],
    ["wrong extension", file(pdf, "resume.docx", docxMime)],
    ["fake ZIP", file(Buffer.from("PK\x03\x04word/document.xml"), "cv.docx", docxMime)],
    ["non-Word XML", file(docx("<data/>"), "cv.docx", docxMime)],
    ["truncated DOCX", file(docx().subarray(0, -5), "cv.docx", docxMime)],
    ["oversize resume", file(Buffer.alloc(config.resume.maxBytes + 1))],
  ])("rejects %s before storage", async (_, resume) => {
    const response = await post({ resume });
    expect(response.status).toBe(422);
    expect((await response.json()).errors.resume).toBeTruthy();
    expect(saveFile).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("accepts a PDF at the exact byte limit and a missing browser type", async () => {
    const offset = pdf.indexOf("startxref");
    const padded = Buffer.concat([pdf.subarray(0, offset), Buffer.alloc(config.resume.maxBytes - pdf.length, 32), pdf.subarray(offset)]);
    expect(await readResume(file(padded, "cv.PDF", ""))).toMatchObject({ mime: "application/pdf" });
  });

  it("rejects path-like filenames and damaged or excessively compressed XML", async () => {
    const damaged = docx();
    const data = damaged.indexOf("[Content_Types].xml") + "[Content_Types].xml".length;
    damaged[data] ^= 1;
    expect(await readResume(file(pdf, "../cv.pdf"))).toMatch(/Rename/);
    expect(await readResume(file(damaged, "bad.docx", docxMime))).toMatch(/read/);
    const large = docx(`<w:document><w:body>${" ".repeat(config.resume.maxBytes)}</w:body></w:document>`);
    expect(await readResume(file(large, "large.docx", docxMime))).toMatch(/read/);
  });

  it("refuses a job ID that does not exist", async () => {
    const response = await post({ jobId: "00000000-0000-4000-8000-000000000099" });
    expect(response.status).toBe(409);
    expect((await response.json()).errors.jobId).toMatch(/no longer/);
    expect(saveFile).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("handles unreadable requests and bounds the full request without a length header", async () => {
    const request = (body: BodyInit) => new Request("http://localhost/api/applications", { method: "POST", body });
    expect((await POST(request("oops"))).status).toBe(400);
    expect((await POST(request(new Uint8Array(config.resume.maxBytes * 2)))).status).toBe(413);
  });

  it.each(["paused", "closed"])("refuses a role that was %s after the form loaded", async (status) => {
    const job = await findJob("product-designer-nepal");
    await db.query("update jobs set status = $1 where id = $2", [status, job.id]);
    try {
      const response = await post({ jobId: job.id });
      expect(response.status).toBe(409);
      expect((await response.json()).errors.jobId).toMatch(/no longer/);
      expect(saveFile).not.toHaveBeenCalled();
      expect(after).not.toHaveBeenCalled();
    } finally {
      await db.query("update jobs set status = 'open' where id = $1", [job.id]);
    }
  });
});

describe("application submission", () => {
  it("rejects a filled bot field before writing any data", async () => {
    const response = await post({ companyFax: "bot", email: "trap@example.com" });
    expect(response.status).toBe(429);
    expect(await db.query("select 1 from candidates where email = 'trap@example.com'")).toEqual([]);
    expect(saveFile).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("limits attempts before parsing the form and allows a different IP and a later window", async () => {
    const vercel = process.env.VERCEL;
    vi.stubEnv("VERCEL", "1");
    const attempt = (ip: string) => POST(new Request("http://localhost/api/applications", {
      method: "POST", body: "invalid", headers: { "x-vercel-forwarded-for": ip },
    }));
    try {
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      for (let i = 0; i < submissionLimits.attemptsPerIp; i++) {
        expect((await attempt("192.0.2.1")).status).toBe(400);
      }
      expect((await attempt("192.0.2.1")).status).toBe(429);
      expect((await attempt("192.0.2.2")).status).toBe(400);
      clock.mockReturnValue(now + submissionLimits.attemptWindowMs);
      expect((await attempt("192.0.2.1")).status).toBe(400);
    } finally {
      vi.stubEnv("VERCEL", vercel);
    }
  });

  it("accepts more than 20 applications from different IPs, even with a full IP cache", async () => {
    const vercel = process.env.VERCEL;
    const maxAddresses = submissionLimits.maxAddresses;
    vi.stubEnv("VERCEL", "1");
    try {
      submissionLimits.maxAddresses = 5;
      for (let i = 1; i <= 21; i++) {
        const response = await post({ email: `applicant${i}@example.com` }, { "x-vercel-forwarded-for": `198.51.100.${i}` });
        expect(response.status).toBe(201);
      }
      expect(saveFile).toHaveBeenCalledTimes(21);
      expect(after).toHaveBeenCalledTimes(21);
      expect(await db.query("select 1 from candidates where email like 'applicant%@example.com'")).toHaveLength(21);
    } finally {
      submissionLimits.maxAddresses = maxAddresses;
      vi.stubEnv("VERCEL", vercel);
    }
  });

  it("sends the personalized HTML receipt to Gmail and stores its plain-text version", async () => {
    for (const key of google) vi.stubEnv(key, "mock");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "mock", expires_in: 3600 });
      }
      if (url !== "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") throw Error("Unexpected URL");
      sent.push(Buffer.from(JSON.parse(String(init.body)).raw, "base64url").toString());
      return Response.json({ id: "mock" });
    });

    const email = "receipt@example.com";
    const fullName = "Ana-María Example";
    const response = await post({ email, fullName });
    expect(await response.json()).toEqual({ title: "AI Product Operator" });
    expect(sent).toHaveLength(0);
    await after.mock.calls[0][0]();
    const { subject, text, html: body } = confirmationEmail(fullName, "AI Product Operator");
    const html = withLetterhead(text, body);
    expect(subject).toContain("received your application");
    expect(html).toContain("Hi Ana-María,");
    expect(html).toContain("<strong>AI Product Operator</strong>");
    expect(html).toContain(">Niural</span>");
    expect(html).not.toContain('src="https:');
    expect(html + text).not.toMatch(/Niural Careers|Demo notice|simulation/);
    expect(sent).toEqual([buildEmail(email, subject, text, html, letterheadPngs)]);
    expect(sent[0]).toContain("Content-Type: multipart/related");
    for (const id of ["wave-left", "logomark", "wave-right"]) {
      expect(html).toContain(`src="cid:${id}@portal.local"`);
      expect(sent[0]).toContain(`Content-ID: <${id}@portal.local>`);
    }
    expect(await db.query("select body from messages where recipient = $1", [email])).toEqual([{ body: text }]);
  });

  it("escapes the submitted name and job title in the HTML receipt", () => {
    const { html } = confirmationEmail("<img> Example", "R&D <Lead>");
    expect(html).toContain("Hi &lt;img&gt;,");
    expect(html).toContain("<strong>R&amp;D &lt;Lead&gt;</strong>");
  });

  it("saves a PDF, history and one confirmation, then schedules screening after the response", async () => {
    const response = await post({ portfolio: null, requiresSponsorship: "yes" });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ title: "AI Product Operator" });
    const [row] = await db.query<{ id: string; resume_path: string }>(
      `select a.*, c.full_name from candidates c join applications a on c.id = a.candidate_id
       where c.email = 'taylor.example@example.com' and a.job_id = $1`, [operator],
    );
    expect(row).toMatchObject({
      full_name: "Taylor Example", status: "applied", screening_state: "pending", requires_sponsorship: true,
      linkedin_url: "https://www.linkedin.com/in/taylor-example", portfolio_url: null, phone: null,
      resume_path: `${row.id}/resume.pdf`, resume_filename: "resume.pdf", resume_mime: "application/pdf",
    });
    expect(saveFile).toHaveBeenCalledWith(row.resume_path, pdf, "application/pdf");
    expect(await db.query("select * from status_history where application_id = $1", [row.id])).toMatchObject([
      { from_status: null, to_status: "applied", actor_type: "candidate", actor_name: "Taylor Example" },
    ]);
    expect(renderToStaticMarkup(await CandidatesPage({ searchParams: Promise.resolve({}) }))).toContain("Taylor Example");
    expect(after).toHaveBeenCalledOnce();
    expect(startScreening).not.toHaveBeenCalled();
    await after.mock.calls[0][0]();
    expect(startScreening).toHaveBeenCalledWith(row.id);
    expect(await db.query("select * from messages where application_id = $1", [row.id])).toMatchObject([
      { recipient: "taylor.example@example.com", channel: "email", status: "sent", is_mock: true,
        subject: expect.stringContaining("AI Product Operator") },
    ]);
  });

  it("reuses a candidate on another role without changing their name and saves DOCX and portfolio", async () => {
    const bytes = docx();
    const response = await post({
      email: "MAYA.TORRES@example.com", fullName: "A Different Name", jobId: engineer, phone: " +977 980-555-0142 ",
      portfolio: " https://github.com/example ", resume: file(bytes, "My CV.DOCX", "application/octet-stream"),
    });
    expect(response.status).toBe(201);
    const rows = await db.query(
      `select c.full_name, a.job_id, a.resume_mime, a.portfolio_url, a.phone, a.requires_sponsorship from candidates c
       join applications a on a.candidate_id = c.id where c.email = 'maya.torres@example.com' order by a.job_id`,
    );
    expect(rows).toMatchObject([
      { full_name: "Maya Torres", job_id: legacyOperator, requires_sponsorship: null },
      { full_name: "Maya Torres", job_id: engineer, resume_mime: docxMime, portfolio_url: "https://github.com/example", phone: "+977 980-555-0142", requires_sponsorship: false },
    ]);
    expect(saveFile).toHaveBeenCalledWith(expect.stringMatching(/^[a-f0-9-]+\/resume\.docx$/), bytes, docxMime);
  });

  it("gives identical public receipts for concurrent applications and never repeats side effects on retry", async () => {
    const email = "race@example.com";
    const responses = await Promise.all([post({ email }), post({ email: email.toUpperCase() })]);
    const retry = await post({ email, requiresSponsorship: "yes" });
    for (const response of [...responses, retry]) {
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ title: "AI Product Operator" });
    }
    expect(saveFile).toHaveBeenCalledOnce();
    expect(after).toHaveBeenCalledOnce();
    await after.mock.calls[0][0]();
    expect(startScreening).toHaveBeenCalledOnce();
    expect(await db.query("select * from messages where recipient = $1", [email])).toHaveLength(1);
    expect(await db.query(
      `select a.requires_sponsorship from applications a join candidates c on c.id = a.candidate_id
       join status_history h on h.application_id = a.id where c.email = $1`, [email],
    )).toEqual([{ requires_sponsorship: false }]);
  });

  it("rolls back a storage failure including candidate and initial history", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const count = () => db.query("select (select count(*) from applications) as apps, (select count(*) from status_history) as history");
    const before = await count();
    vi.mocked(saveFile).mockRejectedValueOnce(new Error("storage unavailable"));
    const response = await post({ email: "storage@example.com" });
    expect(response.status).toBe(503);
    expect((await response.json()).errors.form).toMatch(/try again/);
    expect(await count()).toEqual(before);
    expect(await db.query("select 1 from candidates where email = 'storage@example.com'")).toHaveLength(0);
    expect(after).not.toHaveBeenCalled();
  });

  it("keeps the application and schedules screening when Gmail fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const key of google) vi.stubEnv(key, "mock");
    vi.stubGlobal("fetch", async () => new Response("unavailable", { status: 503 }));
    const email = "failed@example.com";
    const response = await post({ email });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ title: "AI Product Operator" });
    expect(after).toHaveBeenCalledOnce();
    await after.mock.calls[0][0]();
    expect(startScreening).toHaveBeenCalledOnce();
    expect(await db.query(
      `select m.status as email, a.status from messages m join applications a on a.id = m.application_id
       where m.recipient = $1`, [email],
    )).toEqual([{ email: "failed", status: "applied" }]);
  });
});
