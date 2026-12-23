import { Panel } from "@/components/panel";
import { getDb } from "@/lib/db";

/** Phase 3 extends this. */
export async function SchedulingPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const slots = await db.query<{ id: string; starts_at: Date; status: string; name: string; timezone: string }>(
    `select s.id, s.starts_at, s.status, v.name, v.timezone
     from interview_slots s
     join interviews i on i.id = s.interview_id
     join interviewers v on v.id = s.interviewer_id
     where i.application_id = $1 order by s.starts_at`,
    [applicationId],
  );
  return (
    <Panel title="Scheduling">
      {slots.length === 0 && <p>No interview times yet.</p>}
      <ul>
        {slots.map((s) => (
          <li key={s.id}>
            {s.starts_at.toLocaleString("en-US", { timeZone: s.timezone, dateStyle: "medium", timeStyle: "short" })}{" "}
            ({s.timezone}) with {s.name}: {s.status.replaceAll("_", " ")}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
