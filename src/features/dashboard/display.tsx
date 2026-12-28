import { profileStages, type ProfileStage } from "./stages";
import styles from "./dashboard.module.css";

export function StatusBadge({ status }: { status: ProfileStage }) {
  return <span className={styles.badge} data-status={status}>{profileStages[status]}</span>;
}
