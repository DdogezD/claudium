import { useEffect } from 'react'
import { formatTotalUsage, saveCurrentSessionUsage } from './usage-tracker.js'
import type { FpsMetrics } from './utils/fpsTracker.js'
import { writeExitFooter } from './utils/gracefulShutdown.js'

export function useUsageSummary(
  getFpsMetrics?: () => FpsMetrics | undefined,
): void {
  useEffect(() => {
    const f = () => {
      writeExitFooter(formatTotalUsage() + '\n')

      saveCurrentSessionUsage(getFpsMetrics?.())
    }
    process.on('exit', f)
    return () => {
      process.off('exit', f)
    }
  }, [])
}
