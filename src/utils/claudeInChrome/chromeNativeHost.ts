export async function startChromeNativeHost() { return null }
export function stopChromeNativeHost() {}
export function isChromeNativeHostRunning() { return false }

/**
 * Stub: the Chrome native host was stripped from this snapshot. Only reached
 * via the `--chrome-native-host` CLI flag, which is dead here.
 */
export async function runChromeNativeHost(): Promise<void> {}
