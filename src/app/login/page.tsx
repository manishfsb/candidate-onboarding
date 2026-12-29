import type { Metadata } from "next";
import Image from "next/image";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import logomark from "@/features/portal/email-assets/logomark.png";
import { ADMIN, jobOf, listInterviewers } from "@/features/signin/people";
import { SignInForm, type Tile } from "@/features/signin/sign-in-form";
import styles from "@/features/signin/sign-in.module.css";
import { dashboardPath, INTERVIEWER_HOME, isAdmin, isAdminSetUp, profileOf } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const metadata: Metadata = { title: "Log in · Niural hiring", robots: { index: false } };

/** Dana always works. The others are left out when the database does not answer. */
async function tiles(): Promise<Tile[]> {
  const people = await getDb().then(listInterviewers).catch((error) => {
    console.error("Could not list the profiles for the sign-in page:", error instanceof Error ? error.message : error);
    return [];
  });
  return [ADMIN, ...people].map(({ id, name }) => ({ id, name: name.split(" ")[0], note: jobOf(id) }));
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = dashboardPath((await searchParams).next);
  const from = await headers();
  if (isAdmin(from)) redirect(next);
  if (profileOf(from)) redirect(INTERVIEWER_HOME);
  return (
    <div className={styles.page}>
      <span className={styles.logo}><Image src={logomark} alt="Niural" width={34} height={33} priority /></span>
      <h1>Welcome back!</h1>
      {isAdminSetUp()
        ? <SignInForm next={next} tiles={await tiles()} />
        : <p role="alert" className={styles.notice}>Sign-in is not set up. Set ADMIN_PASSWORD and restart the app.</p>}
    </div>
  );
}
