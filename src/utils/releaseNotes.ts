// Release notes fetch stripped (Anthropic GitHub online service)
export async function fetchAndStoreChangelog(): Promise<void> {}
// `_lastSeenVersion` mirrors the upstream signature so callers can pass the
// last release they acknowledged; the stripped stub ignores it.
export async function checkForReleaseNotes(_lastSeenVersion?: string): Promise<{ hasReleaseNotes: boolean }> { return { hasReleaseNotes: false } }
export function getCachedChangelog(): string { return '' }
export function getLatestReleaseVersion(): string { return '' }
export function getRecentReleaseNotes(
  _currentVersion: string,
  _previousVersion?: string | null,
  _changelogContent: string = getStoredChangelogFromMemory(),
): string[] {
  return []
}
export function getStoredChangelogFromMemory(): string { return '' }
export function checkForReleaseNotesSync() { return { hasReleaseNotes: false } }
export async function migrateChangelogFromConfig(): Promise<void> {}
