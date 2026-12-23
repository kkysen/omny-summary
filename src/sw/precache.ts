/** The website's own files, which the service worker saves. */
export interface Precache {
  /** Different for every build. */
  readonly id: string;
  /** From each file's path to its integrity hash. The page itself is `""`. */
  readonly files: Readonly<Record<string, string>>;
}
