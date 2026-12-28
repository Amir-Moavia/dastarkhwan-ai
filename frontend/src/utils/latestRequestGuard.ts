/** Tracks the newest request for each independently loaded dashboard resource. */
export function createLatestRequestGuard<Key extends string>() {
  const versions = new Map<Key, number>();

  return {
    begin(key: Key): number {
      const version = (versions.get(key) ?? 0) + 1;
      versions.set(key, version);
      return version;
    },
    isCurrent(key: Key, version: number): boolean {
      return versions.get(key) === version;
    },
  };
}
