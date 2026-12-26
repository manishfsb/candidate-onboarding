import { stages, type Stage } from "./stages";
import styles from "./dashboard.module.css";

export function StatusBadge({ status }: { status: Stage }) {
  return <span className={styles.badge} data-status={status}>{stages[status]}</span>;
}
