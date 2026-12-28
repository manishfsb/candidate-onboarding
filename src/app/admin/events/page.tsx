import { upcomingEvents } from "@/features/dashboard/activity";
import { EventCalendar } from "@/features/dashboard/event-calendar";
import s from "@/features/dashboard/workspace.module.css";

export default async function EventsPage() {
  return <div className={s.page}><EventCalendar events={await upcomingEvents()} now={new Date()}/></div>;
}
