import { Panel } from "@/components/panel";
import { getDb } from "@/lib/db";
import { STATUS_LABELS, type Status } from "@/lib/status";

/** Phase 2A extends this: resume link and the shortlist override. */
export async function ProfilePanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const history = await db.query<{
    id: number;
    to_status: Status;
    actor_name: string;
    reason: string | null;
    created_at: Date;
  }>(
    "select id, to_status, actor_name, reason, created_at from status_history where application_id = $1 order by id",
    [applicationId],
  );
  return (
    <Panel title="Status history">
      <ol className="space-y-1">
        {history.map((h) => (
          <li key={h.id}>
            {h.created_at.toISOString().slice(0, 10)}: <strong>{STATUS_LABELS[h.to_status]}</strong> by {h.actor_name}
            {h.reason && `. ${h.reason}`}
          </li>
        ))}
      </ol>
    </Panel>
  );
}
