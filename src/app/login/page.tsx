import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import logomark from "@/features/portal/email-assets/logomark.png";
import { listPeople } from "@/features/signin/people";
import { SignInForm, type Tile } from "@/features/signin/sign-in-form";
import styles from "@/features/signin/sign-in.module.css";
import { dashboardPath, INTERVIEWER_HOME, isAdmin, isAdminSetUp, profileOf } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const metadata: Metadata = { title: "Log in · Niural hiring", robots: { index: false } };

const ROUNDS = ["1st", "2nd", "3rd"];

/** The shared account always works. The people are left out when the database does not answer. */
async function tiles(): Promise<Tile[]> {
  const people = await getDb().then(listPeople).catch((error) => {
    console.error("Could not list the profiles for the sign-in page:", error instanceof Error ? error.message : error);
    return [];
  });
  return [
    { id: "admin", name: "Admin", note: "Every stage" },
    ...people.map(({ id, name, round }) => ({ id, name: name.split(" ")[0], note: round ? `${ROUNDS[round - 1] ?? `${round}th`} interview` : "Interviewer" })),
  ];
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
      <p className={styles.intro}>Looking for a job? <Link href="/careers">View open roles</Link></p>
      {isAdminSetUp()
        ? <SignInForm next={next} tiles={await tiles()} />
        : <p role="alert" className={styles.notice}>Sign-in is not set up. Set ADMIN_PASSWORD and restart the app.</p>}
    </div>
  );
}
