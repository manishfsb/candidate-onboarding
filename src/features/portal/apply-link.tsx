"use client";

import Link from "next/link";
import { Icon } from "./job-ui";
import styles from "./portal.module.css";
import { useResumeSession } from "./resume-session";

export function ApplyLink({ slug }: { slug: string }) {
  const { file, reading } = useResumeSession();
  return (
    <Link className={styles.button} href={`/jobs/${slug}/apply`}>
      {file && !reading ? "Apply with resume" : "Apply now"} <Icon name="arrow" />
    </Link>
  );
}
