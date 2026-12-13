import * as React from 'react'
import { Text } from '../ink.js'

export function InterruptedByUser(): React.ReactNode {
  return (
    <>
      <Text dimColor>Interrupted </Text>
      {false ? (
        <Text dimColor>· [ANT-ONLY] /issue to report a model issue</Text>
      ) : (
        <Text dimColor>· What should Claudium do instead?</Text>
      )}
    </>
  )
}