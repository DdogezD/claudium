import * as React from 'react'
import { pathToFileURL } from 'url'
import Link from '../../ink/components/Link.js'
import Image, { useTerminalImageSupport } from '../../ink/components/Image.js'
import { supportsHyperlinks } from '../../ink/supports-hyperlinks.js'
import { Box, Text, useStdin } from '../../ink.js'
import { probeTerminalImageSupport } from '../../utils/terminalImage.js'
import { getStoredImagePath } from '../../utils/imageStore.js'
import { openPath } from '../../utils/browser.js'
import { MessageResponse } from '../MessageResponse.js'

type Props = {
  imageId?: number
  addMargin?: boolean
}

/** Trigger the optional DA1 graphics probe when env detection found nothing. */
function useTerminalImageProbe(querier: ReturnType<typeof useStdin>['internal_querier']): void {
  React.useEffect(() => {
    if (!querier) return
    void probeTerminalImageSupport(querier).catch(() => {})
  }, [querier])
}

/**
 * Renders an image attachment in user messages.
 * Shows as a clickable link if the image is stored and terminal supports hyperlinks.
 * Uses MessageResponse styling to appear connected to the message above,
 * unless addMargin is true (image starts a new user turn without text).
 */
export function UserImageMessage({
  imageId,
  addMargin,
}: Props): React.ReactNode {
  const label = imageId ? `[Image #${imageId}]` : '[Image]'
  const imagePath = imageId ? getStoredImagePath(imageId) : null
  const { internal_querier: querier } = useStdin()
  useTerminalImageProbe(querier)
  const supportsImages = useTerminalImageSupport().protocol !== null

  const chip =
    imagePath && supportsHyperlinks() ? (
      <Link url={pathToFileURL(imagePath).href}>
        <Text>{label}</Text>
      </Link>
    ) : (
      <Text>{label}</Text>
    )

  const content =
    imagePath && supportsImages ? (
      <Image path={imagePath} maxRows={10} onClick={() => void openPath(imagePath)} fallback={chip} />
    ) : (
      chip
    )

  // When this image starts a new user turn (no text before it),
  // show with margin instead of the connected line style
  if (addMargin) {
    return <Box marginTop={1}>{content}</Box>
  }

  return <MessageResponse>{content}</MessageResponse>
}
