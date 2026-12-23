/** What the website was built from. */
export interface BuildInfo {
  readonly version: string;
  readonly commit: string;
  /** ISO 8601 */
  readonly commitDate: string;
  /** Whether there were uncommitted changes. */
  readonly modified: boolean;
}
