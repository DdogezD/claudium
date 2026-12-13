export async function installLatestNative(): Promise<void> {}
export function isNativeInstallation() { return false }
export async function downloadVersion(
  _version: string,
  _stagingPath: string,
): Promise<'npm' | 'binary'> {
  return 'binary'
}
export async function getLatestVersion(_channel: string): Promise<string> {
  return ''
}
