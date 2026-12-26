/** Creates the tables and adds the job postings. Safe to run more than once. */
import { prepareStorage } from "@/lib/adapters/storage";
import { getDb, migrate } from "@/lib/db";
import { seed } from "@/lib/db/seed";

async function main() {
  const db = await getDb();
  await migrate(db);
  await prepareStorage();
  const added = await seed(db);
  console.log(added ? "Tables ready, job postings added." : "Tables ready, job postings were already there.");
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
