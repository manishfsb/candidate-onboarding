import Link from "next/link";
import { getDb } from "@/lib/db";
import { STATUS_LABELS, type Status } from "@/lib/status";

/** Placeholder. Phase 2A replaces this page. */
export default async function AdminPage() {
  const db = await getDb();
  const rows = await db.query<{ id: string; full_name: string; title: string; status: Status; score: number | null }>(
    `select a.id, c.full_name, j.title, a.status,
       (select score from screenings s where s.application_id = a.id order by s.id desc limit 1) as score
     from applications a
     join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id
     order by a.submitted_at desc`,
  );
  return (
    <>
      <h1 className="text-2xl font-semibold">Candidates</h1>
      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-stone-600">
            <tr>
              <th className="py-2 pr-4">Name</th>
              <th className="pr-4">Role</th>
              <th className="pr-4">AI score</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200">
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="py-2 pr-4">
                  <Link className="underline" href={`/admin/candidates/${row.id}`}>{row.full_name}</Link>
                </td>
                <td className="pr-4">{row.title}</td>
                <td className="pr-4 tabular-nums">{row.score ?? "Not scored"}</td>
                <td>{STATUS_LABELS[row.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
