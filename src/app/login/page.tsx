import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import logomark from "@/features/portal/email-assets/logomark.png";
import { SignInForm } from "@/features/signin/sign-in-form";
import styles from "@/features/signin/sign-in.module.css";
import { dashboardPath, isAdmin, isAdminSetUp, USERNAME } from "@/lib/auth";

export const metadata: Metadata = { title: "Log in · Niural hiring", robots: { index: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = dashboardPath((await searchParams).next);
  if (isAdmin(await headers())) redirect(next);
  return (
    <div className={styles.page}>
      <span className={styles.logo}><Image src={logomark} alt="Niural" width={34} height={33} priority /></span>
      <h1>Welcome back!</h1>
      <p className={styles.intro}>Looking for a job? <Link href="/careers">View open roles</Link></p>
      {isAdminSetUp()
        ? <SignInForm next={next} username={USERNAME} />
        : <p role="alert" className={styles.notice}>Sign-in is not set up. Set ADMIN_PASSWORD and restart the app.</p>}
    </div>
  );
}
