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
    </div>
  </div>;
}
