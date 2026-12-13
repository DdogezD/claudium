/**
 * UI types for the /plugin command.
 */

/**
 * Discriminated union describing which screen the plugin settings UI is
 * currently showing.
 */
export type ViewState =
  | { type: 'menu' }
  | { type: 'help' }
  | { type: 'validate'; path?: string }
  | {
      type: 'browse-marketplace'
      targetMarketplace?: string
      targetPlugin?: string
    }
  | { type: 'discover-plugins'; targetPlugin?: string }
  | {
      type: 'manage-plugins'
      targetPlugin?: string
      targetMarketplace?: string
      action?: 'enable' | 'disable' | 'uninstall'
    }
  | { type: 'marketplace-menu' }
  | { type: 'marketplace-list' }
  | { type: 'add-marketplace'; initialValue?: string }
  | {
      type: 'manage-marketplaces'
      targetMarketplace?: string
      action?: 'update' | 'remove'
    }

/**
 * Props for the top-level `PluginSettings` component.
 */
export type PluginSettingsProps = {
  /** Called when the settings UI completes, optionally with a result message. */
  onComplete: (result?: string) => void
  /** Raw arguments passed to `/plugin`. */
  args?: string
  /** When true, show a banner pointing users at the MCP move. */
  showMcpRedirectMessage?: boolean
}
