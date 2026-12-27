/**
 * What other phases call. `beginScheduling` runs when someone is shortlisted, and again when a
 * finished interview leaves another round. `cancelInterviews` runs when someone leaves the
 * interview stage. Neither throws.
 */
export { beginScheduling } from "./offer";
export { cancelInterviews } from "./cancel";
