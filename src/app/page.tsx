import Link from "next/link";
import { openJobs } from "@/features/portal/jobs";
import { RoleList } from "@/features/portal/role-list";
import { RoleMatcher } from "@/features/portal/role-matcher";
import { Sky } from "@/features/portal/sky";
import styles from "@/features/portal/portal.module.css";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Careers at Niural",
  description: "Explore open roles and apply to join Niural.",
};

export default async function CareersPage() {
  const jobs = await openJobs();
  return (
    <div className={styles.portal}>
      <div className={styles.banner}>
        <Sky />
        <div className="relative min-[671px]:w-[54%]">
          <p className="mb-2 text-sm font-semibold tracking-wide text-blue-800">Demo portal · December 24, 2026</p>
          <h1 className="text-[clamp(2rem,5.4vw,3.625rem)] leading-tight font-bold tracking-[-0.055em]">
            Careers at <span className="text-blue-700">Niural</span>
          </h1>
          <h2 className="mt-3 text-lg font-semibold tracking-tight md:text-xl">
            Invent Today. Shape Tomorrow.
          </h2>
          <p className="mt-2 max-w-[25rem] leading-relaxed text-slate-700 md:text-lg">
            We are a team with massive ambitions. If your heart jumps a little when you read what&apos;s
            <br />
            below, reach out.
          </p>
        </div>
      </div>
      {jobs.length > 0 && <RoleMatcher maxBytes={config.resume.maxBytes} />}
      <RoleList jobs={jobs} />
      <footer className="mt-10 text-sm text-slate-600">
        This is a demo, not Niural&apos;s official careers site. <Link href="/privacy" className="text-blue-800 underline">Privacy</Link>
      </footer>
    </div>
  );
}
