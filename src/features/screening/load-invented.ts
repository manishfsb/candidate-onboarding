import type { Db } from "@/lib/db";
import { inventedKind, inventResearch, type Kind } from "./invented";
import { dbJson } from "./json";
import { loadSubject, resumeBrief, type StoredResearch } from "./research";

interface Person { id: string; name: string; email: string; job: string; research: StoredResearch | null; is_mock: boolean | null; at: Date | null }

const SELECT = `select a.id, c.full_name as name, c.email, j.title as job, r.result as research, r.is_mock, r.created_at as at
  from applications a join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
  left join lateral (select * from research_profiles where application_id = a.id order by id desc limit 1) r on true
  where exists (select 1 from screenings s where s.application_id = a.id)`;

/** Everyone in the database who has a kind of invented profile planned. Reads only. */
export async function plannedPeople(db: Db): Promise<Planned[]> {
  const people = await db.query<Person>(`${SELECT} order by c.full_name`);
  return people.flatMap((person) => {
    const kind = inventedKind(person.name);
    return kind ? [{ ...person, kind }] : [];
  });
}

type Planned = Person & { kind: Kind };

/**
 * The applications that the names or IDs stand for. A name is refused when it could be the wrong person: several
 * applications have it, or the application has real research, which mocked profiles would hide.
 */
export function choosePeople(people: Planned[], wanted: string[], hidesResearch: boolean): Planned[] {
  const chosen = wanted.map((value) => {
    const byId = people.find(({ id }) => id === value);
    if (byId) return byId;
    const same = people.filter(({ name }) => name === value);
    const list = same.map(({ id, email }) => `${id} (${email})`).join(", ");
    if (!same.length) throw new Error(`Not in the list: ${value}. Nothing was changed.`);
    if (same.length > 1) throw new Error(`Several applications are from ${value}. Use an ID: ${list}. Nothing was changed.`);
    if (hidesResearch && same[0].research && !same[0].is_mock) throw new Error(`${value} has real research, which would be hidden. To do it anyway, use the ID: ${list}. Nothing was changed.`);
    return same[0];
  });
  return [...new Set(chosen)];
}

/** Adds a mocked row on top. Real research stays in the database and shows again after `removeInvented`. */
export async function addInvented(db: Db, applicationId: string, kind: Kind): Promise<"added" | "already there" | "research is running" | "not screened"> {
  return db.tx(async (t) => {
    await t.query("select 1 from applications where id = $1 for update", [applicationId]);
    const [person] = await t.query<Person>(`${SELECT} and a.id = $1`, [applicationId]);
    if (!person) return "not screened";
    if (person.research?.invented) return "already there";
    if (person.research?.state === "running") return "research is running";
    const subject = await loadSubject(t, applicationId);
    const invented = await inventResearch(subject, subject.screening!, kind);
    // The brief is about the resume, so the one Claude wrote stays on the page.
    const result: StoredResearch = { ...invented, brief: (!person.is_mock && resumeBrief(person.research ?? undefined)) || "" };
    await t.query("insert into research_profiles (application_id, result, model, is_mock) values ($1, $2, 'mock', true)", [applicationId, dbJson(result)]);
    return "added";
  });
}

/** Deletes only invented rows. Returns how many. */
export const removeInvented = async (db: Db, applicationId: string): Promise<number> =>
  (await db.query("delete from research_profiles where application_id = $1 and is_mock and result ? 'invented' returning id", [applicationId])).length;
