import { Panel } from "@/components/panel";
import { getDb } from "@/lib/db";

/** Phase 5 extends this. */
export async function OfferPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const [offer] = await db.query<{ status: string }>(
    "select status from offers where application_id = $1 and status <> 'withdrawn'",
    [applicationId],
  );
  return (
    <Panel title="Offer">
      <p>{offer ? `Offer ${offer.status}.` : "No offer yet."}</p>
    </Panel>
  );
}
