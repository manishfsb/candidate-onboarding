import { getDb } from "@/lib/db";
import type { Status } from "@/lib/status";

export async function upcomingEvents() {
  const db = await getDb();
  return db.query<{ id: string; title: string; full_name: string; round: number; starts_at: Date }>(
    `select a.id, j.title, c.full_name, i.round, s.starts_at
     from interviews i join interview_slots s on i.id = s.interview_id
     join applications a on a.id = i.application_id join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id
     where i.status = 'confirmed' and s.status = 'confirmed' and s.ends_at > now()
       and a.status in ('in_interview', 'shortlisted')
     order by s.starts_at`,
  );
}

export async function activity(applicationsOnly = false) {
  const db = await getDb();
  return db.query<{ id: string; title: string; full_name: string; to_status: Status; created_at: Date }>(
    `select a.id, j.title, c.full_name, h.to_status, h.created_at
     from status_history h join applications a on a.id = h.application_id
     join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     where not $1::boolean or h.to_status = 'applied'
     order by h.created_at desc, h.id desc limit $2`,
    [applicationsOnly, applicationsOnly ? 5 : 100],
  );
}
