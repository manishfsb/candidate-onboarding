import { TimePreference } from "@/features/dashboard/local-time";
import s from "@/features/dashboard/workspace.module.css";

export default function Settings() {
  return <div className={s.page}>
    <header className={s.greeting}><h1>Settings</h1></header>
    <div className={s.paper}>
      <div className={s.event}><strong>Signed in as</strong><span>admin</span></div>
      <TimePreference />
    </div>
  </div>;
}
