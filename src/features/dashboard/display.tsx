import { profileStages, type ProfileStage } from "./stages";
import styles from "./dashboard.module.css";

export function StatusBadge({ status, name = profileStages[status] }: { status: ProfileStage; name?: string }) {
  return <span className={styles.badge} data-status={status}>{name}</span>;
}
