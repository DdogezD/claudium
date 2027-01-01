import * as React from 'react'
import { useContext } from 'react'
import { Box, NoSelect, Text } from '../ink.js'
import { Ratchet } from './design-system/Ratchet.js'

type Props = {
  children: React.ReactNode
  height?: number
  branch?: boolean
  /** Gutter symbol; defaults to the branch connector. Pass null to keep the gutter width without a glyph. */
  glyph?: string | null
}

export function MessageResponse({
  children,
  height,
  branch = false,
  glyph = '⎿',
}: Props): React.ReactNode {
  const isMessageResponse = useContext(MessageResponseContext)
  if (isMessageResponse && !branch) {
    return children
  }
  const content = (
    <MessageResponseProvider>
      <Box flexDirection="row" height={height} overflowY="hidden">
        <NoSelect fromLeftEdge flexShrink={0}>
          <Text dimColor>{branch ? '' : '  '}{glyph ?? ' '} &nbsp;</Text>
        </NoSelect>
        <Box flexShrink={1} flexGrow={1}>
          {children}
        </Box>
      </Box>
    </MessageResponseProvider>
  )
  if (height !== undefined || branch) {
    return content
  }
  return <Ratchet lock="offscreen">{content}</Ratchet>
}

// This is a context that is used to determine if the message response
// is rendered as a descendant of another MessageResponse. We use it
// to avoid accidental nested ⎿ characters. Explicit branches still render
// their gutter, aligned with the parent response's content.
const MessageResponseContext = React.createContext(false)

function MessageResponseProvider({
  children,
}: {
  children: React.ReactNode
}): React.ReactNode {
  return (
    <MessageResponseContext.Provider value={true}>
      {children}
    </MessageResponseContext.Provider>
  )
}
