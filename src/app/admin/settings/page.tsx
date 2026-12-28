import Link from "next/link";
import { Icon } from "@/features/dashboard/icons";
import { TimePreference } from "@/features/dashboard/local-time";
import { signOut } from "@/features/signin/actions";
import s from "@/features/dashboard/workspace.module.css";

export default function Settings() {
  return <div className={s.page}>
    <header className={s.greeting}><h1>Settings</h1></header>
    <div className={s.paper}>
      <div className={s.event}><strong>Signed in as</strong><span>admin</span>
        <form action={signOut}><button className={s.outline}>Sign out</button></form></div>
      <TimePreference />
      <div className={s.event}><strong>Emails and Slack messages sent by the app</strong>
        <Link href="/admin/outbox" className={s.outline}><Icon name="mail"/>Outbox</Link></div>
    </div>
  </div>;
}
