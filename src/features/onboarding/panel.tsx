import { Panel } from "@/components/panel";
import { getDb } from "@/lib/db";

/** Phase 6 extends this. */
export async function OnboardingPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const [row] = await db.query<{ joined_at: Date | null }>(
    "select joined_at from onboarding where application_id = $1",
    [applicationId],
  );
  return (
    <Panel title="Slack onboarding">
      <p>{row?.joined_at ? "Joined Slack." : row ? "Invited, has not joined yet." : "Not invited yet."}</p>
    </Panel>
  );
}
