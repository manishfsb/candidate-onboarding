/**
 * Shows invented LinkedIn, X and GitHub profiles, marked "Mocked", for people who are already in the database.
 * Makes no Claude calls and no web requests. Stop the app first if it uses the local database.
 *   npm run demo:profiles                                      lists who it is for. Changes nothing
 *   npm run demo:profiles -- --write "Ethan Parker" ...        adds them for these people only
 *   npm run demo:profiles -- --undo "Ethan Parker" ...         removes them. Earlier research shows again
 */
import { addInvented, plannedPeople, removeInvented } from "@/features/screening/load-invented";
import { isLive } from "@/lib/config";
import { getDb } from "@/lib/db";

async function main() {
  const [mode, ...names] = process.argv.slice(2);
  if (mode && mode !== "--write" && mode !== "--undo") throw new Error("Use --write or --undo, followed by names in quotes.");
  if (mode && !names.length) throw new Error("Name the people, each in quotes. Nothing was changed.");
  const db = await getDb();
  const people = await plannedPeople(db);
  console.log(isLive.database() ? "Database: the one in DATABASE_URL (live)" : "Database: local");
  const unknown = names.filter((name) => !people.some((person) => person.name === name));
  if (unknown.length) throw new Error(`Not in the list: ${unknown.join(", ")}. Nothing was changed.`);
  for (const { id, name, email, job, kind, research, is_mock, at } of people) {
    const now = !research ? "no research" : research.invented ? "mocked profiles" : research.state ? `research ${research.state}`
      : `${is_mock ? "plain mock" : "real research"} from ${at!.toISOString().slice(0, 10)}${is_mock ? "" : ", which would be hidden and not deleted"}`;
    const label = `${name} <${email}>, ${job}: ${kind}. Now: ${now}`;
    if (!mode) console.log(label);
    else if (names.includes(name))
      console.log(`${label}. ${mode === "--write" ? await addInvented(db, id, kind) : `${await removeInvented(db, id)} removed`}`);
  }
  if (!mode) console.log("Nothing was changed.");
}

main().then(() => process.exit(0), (error: Error) => {
  console.error(error.message);
  process.exit(1);
});
