import * as React from 'react'
import { Box, Text } from '../ink.js'
import type { ContextData } from '../utils/analyzeContext.js'
import { getDisplayPath } from '../utils/file.js'
import { formatTokens } from '../utils/format.js'
import {
  getSourceDisplayName,
  type SettingSource,
} from '../utils/settings/constants.js'

const RESERVED_CATEGORY_NAME = 'Autocompact buffer'

/**
 * One-liner for the legend header showing what context-collapse has done.
 * Returns null when nothing's summarized/staged so we don't add visual
 * noise in the common case. This is the one place a user can see that
 * their context was rewritten — the <collapsed> placeholders are isMeta
 * and don't appear in the conversation view.
 */
function CollapseStatus(): React.ReactNode {
  return null
}

// Order for displaying source groups: Project > User > Managed > Plugin > Built-in
const SOURCE_DISPLAY_ORDER = [
  'Project',
  'User',
  'Managed',
  'Plugin',
  'Built-in',
]

/** Group items by source type for display, sorted by tokens descending within each group */
function groupBySource<
  T extends { source: SettingSource | 'plugin' | 'built-in'; tokens: number },
>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = getSourceDisplayName(item.source)
    const existing = groups.get(key) || []
    existing.push(item)
    groups.set(key, existing)
  }
  // Sort each group by tokens descending
  for (const [key, group] of groups.entries()) {
    groups.set(
      key,
      group.sort((a, b) => b.tokens - a.tokens),
    )
  }
  // Return groups in consistent order
  const orderedGroups = new Map<string, T[]>()
  for (const source of SOURCE_DISPLAY_ORDER) {
    const group = groups.get(source)
    if (group) {
      orderedGroups.set(source, group)
    }
  }
  return orderedGroups
}

interface Props {
  data: ContextData
}

export function ContextVisualization({ data }: Props): React.ReactNode {
  const {
    categories,
    totalTokens,
    rawMaxTokens,
    percentage,
    gridRows: rawGridRows,
    model,
    memoryFiles,
    mcpTools,
    agents,
    skills,
  } = data

  // Filter out categories with 0 tokens for the legend, and exclude Free space, Autocompact buffer, and deferred
  const visibleCategories = categories.filter(
    cat =>
      cat.tokens > 0 &&
      cat.name !== 'Free space' &&
      cat.name !== RESERVED_CATEGORY_NAME &&
      !cat.isDeferred,
  )
  // Check if MCP tools are deferred (loaded on-demand via tool search)
  const hasDeferredMcpTools = categories.some(
    cat => cat.isDeferred && cat.name.includes('MCP'),
  )
  const autocompactCategory = categories.find(
    cat => cat.name === RESERVED_CATEGORY_NAME,
  )

  const hasFreeSpaceLegend =
    (categories.find(c => c.name === 'Free space')?.tokens ?? 0) > 0
  const hasAutocompactLegend = !!autocompactCategory && autocompactCategory.tokens > 0

  // Height of the right-hand legend block (model line + blank + subtitle +
  // category rows + Free space + Autocompact buffer), so the grid on the left
  // ends on the exact same row as the legend.
  const legendRowCount =
    3 +
    visibleCategories.length +
    (hasFreeSpaceLegend ? 1 : 0) +
    (hasAutocompactLegend ? 1 : 0)

  // Reshape the fixed square pool into rows matching legendRowCount, keeping a
  // wide landscape rectangle. Pad the final row with blank cells so row widths
  // stay even.
  const flatSquares = rawGridRows.flat()
  const total = flatSquares.length
  const gridCols = Math.max(1, Math.ceil(total / Math.max(1, legendRowCount)))
  const gridRows: Array<Array<(typeof flatSquares)[number] | null>> = []
  for (let r = 0; r < legendRowCount; r++) {
    // Distribute squares evenly across rows so the last row isn't left empty
    // when total isn't a multiple of gridCols.
    const startIdx = Math.round((r * total) / legendRowCount)
    const endIdx = Math.round(((r + 1) * total) / legendRowCount)
    const row: Array<(typeof flatSquares)[number] | null> = flatSquares.slice(
      startIdx,
      endIdx,
    )
    while (row.length < gridCols) row.push(null)
    gridRows.push(row)
  }

  return (
    <Box flexDirection="column" paddingLeft={1}>
      <Box flexDirection="row" gap={2}>
        {/* Fixed size grid */}
        <Box flexDirection="column" flexShrink={0}>
          {gridRows.map((row, rowIndex) => (
            <Box key={rowIndex} flexDirection="row" flexShrink={0}>
              {row.map((square, colIndex) => {
                if (!square) {
                  return <Text key={colIndex}>{'  '}</Text>
                }
                if (square.categoryName === 'Free space') {
                  return (
                    <Text key={colIndex} dimColor>
                      {'⛶ '}
                    </Text>
                  )
                }
                if (square.categoryName === RESERVED_CATEGORY_NAME) {
                  return (
                    <Text key={colIndex} color={square.color}>
                      {'⛝ '}
                    </Text>
                  )
                }
                return (
                  <Text key={colIndex} color={square.color}>
                    {square.squareFullness >= 0.7 ? '⛁ ' : '⛀ '}
                  </Text>
                )
              })}
            </Box>
          ))}
        </Box>

        {/* Legend to the right */}
        <Box flexDirection="column" flexShrink={0}>
          <Text dimColor>
            {model} · {formatTokens(totalTokens)}/{formatTokens(rawMaxTokens)}{' '}
            tokens ({percentage}%)
          </Text>
          <CollapseStatus />
          <Text> </Text>
          <Text dimColor italic>
            Estimated usage by category
          </Text>
          {visibleCategories.map((cat, index) => {
            const tokenDisplay = formatTokens(cat.tokens)
            // Show "N/A" for deferred categories since they don't count toward context
            const percentDisplay = cat.isDeferred
              ? 'N/A'
              : `${((cat.tokens / rawMaxTokens) * 100).toFixed(1)}%`
            const isReserved = cat.name === RESERVED_CATEGORY_NAME
            const displayName = cat.name
            // Deferred categories don't appear in grid, so show blank instead of symbol
            const symbol = cat.isDeferred ? ' ' : isReserved ? '⛝' : '⛁'

            return (
              <Box key={index}>
                <Box width={2} flexShrink={0}>
                  <Text color={cat.color}>{symbol}</Text>
                </Box>
                <Text>{displayName}: </Text>
                <Text dimColor>
                  {tokenDisplay} tokens ({percentDisplay})
                </Text>
              </Box>
            )
          })}
          {(categories.find(c => c.name === 'Free space')?.tokens ?? 0) > 0 && (
            <Box>
              <Box width={2} flexShrink={0}>
                <Text dimColor>⛶</Text>
              </Box>
              <Text>Free space: </Text>
              <Text dimColor>
                {formatTokens(
                  categories.find(c => c.name === 'Free space')?.tokens || 0,
                )} tokens (
                {(
                  ((categories.find(c => c.name === 'Free space')?.tokens ||
                    0) /
                    rawMaxTokens) *
                  100
                ).toFixed(1)}
                %)
              </Text>
            </Box>
          )}
          {autocompactCategory && autocompactCategory.tokens > 0 && (
            <Box>
              <Box width={2} flexShrink={0}>
                <Text color={autocompactCategory.color}>⛝</Text>
              </Box>
              <Text dimColor>{autocompactCategory.name}: </Text>
              <Text dimColor>
                {formatTokens(autocompactCategory.tokens)} tokens (
                {((autocompactCategory.tokens / rawMaxTokens) * 100).toFixed(1)}
                %)
              </Text>
            </Box>
          )}
        </Box>
      </Box>

      <Box flexDirection="column" marginTop={1} gap={1}>
        {mcpTools.length > 0 && (
          <Box flexDirection="column">
            <Box>
              <Text bold>MCP tools</Text>
              <Text dimColor>
                {' '}
                · /mcp{hasDeferredMcpTools ? ' (loaded on-demand)' : ''}
              </Text>
            </Box>
            {(() => {
              const loadedTools = mcpTools.filter(t => t.isLoaded)
              const deferredTools = mcpTools.filter(t => !t.isLoaded)
              // Group into Loaded / Available ONLY when deferred tools exist;
              // otherwise list all tools once (never render both lists).
              if (deferredTools.length === 0) {
                return (
                  <Box flexDirection="column">
                    {mcpTools.map((tool, i) => (
                      <Box key={i}>
                        <Text>└ {tool.name}: </Text>
                        <Text dimColor>{formatTokens(tool.tokens)} tokens</Text>
                      </Box>
                    ))}
                  </Box>
                )
              }
              return (
                <Box flexDirection="column" gap={1}>
                  {loadedTools.length > 0 && (
                    <Box flexDirection="column">
                      <Text dimColor>Loaded</Text>
                      {loadedTools.map((tool, i) => (
                        <Box key={i}>
                          <Text>└ {tool.name}: </Text>
                          <Text dimColor>{formatTokens(tool.tokens)} tokens</Text>
                        </Box>
                      ))}
                    </Box>
                  )}
                  {deferredTools.length > 0 && (
                    <Box flexDirection="column">
                      <Text dimColor>Available</Text>
                      {deferredTools.map((tool, i) => (
                        <Box key={i}>
                          <Text dimColor>└ {tool.name}</Text>
                        </Box>
                      ))}
                    </Box>
                  )}
                </Box>
              )
            })()}
          </Box>
        )}

        {agents.length > 0 && (
          <Box flexDirection="column">
            <Box>
              <Text bold>Custom agents</Text>
              <Text dimColor> · /agents</Text>
            </Box>
            <Box flexDirection="column" marginTop={0} gap={1}>
              {Array.from(groupBySource(agents).entries()).map(
                ([sourceDisplay, sourceAgents]) => (
                  <Box key={sourceDisplay} flexDirection="column">
                    <Text dimColor>{sourceDisplay}</Text>
                    {sourceAgents.map((agent, i) => (
                      <Box key={i}>
                        <Text>└ {agent.agentType}: </Text>
                        <Text dimColor>{formatTokens(agent.tokens)} tokens</Text>
                    </Box>
                  ))}
                </Box>
              ),
            )}
            </Box>
          </Box>
        )}

        {memoryFiles.length > 0 && (
          <Box flexDirection="column">
            <Box>
              <Text bold>Memory files</Text>
              <Text dimColor> · /memory</Text>
            </Box>
            {memoryFiles.map((file, i) => (
              <Box key={i}>
                <Text wrap="truncate-middle">
                  └ {getDisplayPath(file.path)}
                </Text>
                <Box flexShrink={0}>
                  <Text>
                    : <Text dimColor>{formatTokens(file.tokens)} tokens</Text>
                  </Text>
                </Box>
              </Box>
            ))}
          </Box>
        )}

        {skills && skills.tokens > 0 && (
          <Box flexDirection="column">
            <Box>
              <Text bold>Skills</Text>
              <Text dimColor> · /skills</Text>
            </Box>
            <Box flexDirection="column" marginTop={0} gap={1}>
              {Array.from(groupBySource(skills.skillFrontmatter).entries()).map(
                ([sourceDisplay, sourceSkills]) => (
                  <Box key={sourceDisplay} flexDirection="column">
                    <Text dimColor>{sourceDisplay}</Text>
                    {sourceSkills.map((skill, i) => (
                      <Box key={i}>
                        <Text>└ {skill.name}: </Text>
                        <Text dimColor>{formatTokens(skill.tokens)} tokens</Text>
                    </Box>
                  ))}
                </Box>
              ),
            )}
            </Box>
          </Box>
        )}

      </Box>
    </Box>
  )
}
