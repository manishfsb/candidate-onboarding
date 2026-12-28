import { calendarEvents } from "@/features/dashboard/activity";
import { EventCalendar } from "@/features/dashboard/event-calendar";
import { RefreshOnReturn } from "@/features/dashboard/relative-time";
import s from "@/features/dashboard/workspace.module.css";

export default async function EventsPage() {
  return <div className={s.page}><RefreshOnReturn/><EventCalendar events={await calendarEvents()} now={new Date()}/></div>;
}
