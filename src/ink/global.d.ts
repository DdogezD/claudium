import type { ReactNode, Ref } from 'react'
import type { Props as BoxProps } from './components/Box.js'
import type { Props as TextProps } from './components/Text.js'
import type { DOMElement } from './dom.js'
import type { ClickEvent } from './events/click-event.js'
import type { FocusEvent } from './events/focus-event.js'
import type { KeyboardEvent } from './events/keyboard-event.js'
import type { Styles, TextStyles } from './styles.js'

// Host element prop shapes. These are the intrinsic JSX elements created by
// the custom reconciler (see reconciler.ts / dom.ts ElementNames). Each gets
// an open index signature because the reconciler forwards unrecognised props
// straight to setAttribute (e.g. ScrollBox passes `stickyScroll`).
type InkBoxProps = {
  ref?: Ref<DOMElement>
  style?: Styles
  tabIndex?: BoxProps['tabIndex']
  autoFocus?: BoxProps['autoFocus']
  onClick?: (event: ClickEvent) => void
  onRightClick?: (event: ClickEvent) => void
  onFocus?: (event: FocusEvent) => void
  onFocusCapture?: (event: FocusEvent) => void
  onBlur?: (event: FocusEvent) => void
  onBlurCapture?: (event: FocusEvent) => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  contentOnlyHit?: boolean | 'row'
  onKeyDown?: (event: KeyboardEvent) => void
  onKeyDownCapture?: (event: KeyboardEvent) => void
  children?: ReactNode
  [key: string]: unknown
}

type InkTextProps = {
  style?: Styles
  textStyles?: TextStyles
  children?: ReactNode
  [key: string]: unknown
}

type InkVirtualTextProps = InkTextProps

type InkLinkProps = {
  href?: string
  children?: ReactNode
  [key: string]: unknown
}

type InkRawAnsiProps = {
  rawText?: string
  rawWidth?: number
  rawHeight?: number
  [key: string]: unknown
}

type InkProgressProps = {
  children?: ReactNode
  [key: string]: unknown
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'ink-box': InkBoxProps
      'ink-text': InkTextProps
      'ink-virtual-text': InkVirtualTextProps
      'ink-link': InkLinkProps
      'ink-raw-ansi': InkRawAnsiProps
      'ink-progress': InkProgressProps
    }
  }
}

export type { InkBoxProps, InkLinkProps, InkProgressProps, InkRawAnsiProps, InkTextProps }
