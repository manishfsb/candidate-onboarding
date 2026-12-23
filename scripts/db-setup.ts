/** Creates the tables and adds the demo candidates. Safe to run more than once. */
import { getDb, migrate } from "@/lib/db";
import { seed } from "@/lib/db/seed";

async function main() {
  const db = await getDb();
  await migrate(db);
  const added = await seed(db);
  console.log(added ? "Tables ready, demo data added." : "Tables ready, demo data was already there.");
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
