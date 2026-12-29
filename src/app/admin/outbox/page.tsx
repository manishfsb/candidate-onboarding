import { MockLabel } from "@/components/panel";
import { LocalTime } from "@/features/dashboard/local-time";
import { getDb } from "@/lib/db";
import { emailHider } from "@/lib/hide-emails";

interface MessageRow {
  id: string;
  channel: string;
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  error: string | null;
  is_mock: boolean;
  created_at: Date;
}

/** Every email and Slack message, including the ones that were only mocked. */
export default async function OutboxPage() {
  const db = await getDb();
  const rows = await db.query<MessageRow>("select * from messages order by created_at desc limit 100");
  const hide = emailHider(await db.query("select full_name as name, email from candidates union all select name, email from interviewers"));
  return (
    <div className="mx-auto max-w-4xl p-6">
      <h1 className="text-2xl font-semibold">Outbox</h1>
      {rows.length === 0 && <p className="mt-6 text-sm text-stone-600">No messages yet.</p>}
      <ul className="mt-6 divide-y divide-stone-200">
        {rows.map((m) => (
          <li key={m.id} className="py-4 text-sm">
            <p className="font-medium">{hide(m.subject ?? m.channel)} {m.is_mock && <MockLabel />}</p>
            <p className="text-stone-600">
              {m.channel} to {hide(m.recipient)}, {m.status}, <LocalTime at={m.created_at} />
            </p>
            {m.error && <p className="text-red-700">{hide(m.error)}</p>}
            <p className="mt-2 whitespace-pre-wrap">{hide(m.body)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
