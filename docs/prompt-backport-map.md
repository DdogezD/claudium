# 上游 Claude Code 2.1.87 提示词 ↔ Claudium 对应表

基线：claudium 首个提交 `4b9d30f`（Claude Code 2.1.87，248 个上游提示词文件）对比当前 HEAD（`fbb7752`）。
上游来源：`Piebald-AI/claude-code-system-prompts` 的 `v2.1.87` 与 `v2.1.337`。

分类（对 2.1.87 共 248 个提示词）：

| 分类 | 数量 | 含义 |
|---|---|---|
| present | 189 | claudium HEAD 仍保留该提示词（部分段落内联在 `src/constants/prompts.ts` / `src/utils/messages.ts`） |
| ours-changed | 19 | 基线存在、HEAD 已改写/删除/桩化（claudium 自有更改） |
| absent | 40 | 基线就没有（未随 fork 带入或被裁剪的上游功能） |

2.1.337 状态（token 归一化后的句子级匹配，已做去品牌/占位符通配）：

- present: same 64 / changed 74 / removed 51
- ours-changed: same 6 / changed 9 / removed 4
- absent: same 6 / changed 10 / removed 24

## 1. 属于 claudium 自有的更改（ours-changed）

| 上游 2.1.87 提示词 | 位置 / 处置 | 2.1.337 |
|---|---|---|
| agent-prompt-claude-guide-agent.md | `claudeCodeGuideAgent` 内建代理已删除（功能剥离） | 已改 |
| agent-prompt-prompt-suggestion-generator-v2.md | `PromptSuggestion` 服务已删除（功能剥离） | 已改 |
| agent-prompt-schedule-slash-command.md | `scheduleRemoteAgents` skill 已删除（远程调度功能剥离） | 已改 |
| agent-prompt-session-title-and-branch-generation.md | `teleport` 已删除（远程会话功能剥离） | 已删除 |
| agent-prompt-status-line-setup.md | `statuslineSetup` 内建代理已删除（功能剥离） | 已改 |
| skill-build-with-claude-api-reference-guide.md | `claudeApi` skill 已删除（功能剥离） | 已删除 |
| skill-stuck-slash-command.md | `stuck` skill 桩化（ant-only） | 已删除 |
| system-prompt-censoring-assistance-with-malicious-activities.md | `CYBER_RISK_INSTRUCTION` 清空（去 Anthropic 安全政策文本） | 不变 |
| system-prompt-chrome-browser-mcp-tools.md | `claudeInChrome` 已删除（功能剥离） | 已改 |
| system-prompt-claude-in-chrome-browser-automation.md | `claudeInChrome` 已删除（功能剥离） | 已改 |
| system-prompt-insights-at-a-glance-summary.md | `/insights` 已删除（功能剥离） | 不变 |
| system-prompt-insights-friction-analysis.md | `/insights` 已删除（功能剥离） | 不变 |
| system-prompt-insights-on-the-horizon.md | `/insights` 已删除（功能剥离） | 不变 |
| system-prompt-insights-session-facets-extraction.md | `/insights` 已删除（功能剥离） | 不变 |
| system-prompt-insights-suggestions.md | `/insights` 已删除（功能剥离） | 已改 |
| system-prompt-minimal-mode.md | `main.tsx` `--bare` 帮助文本改写（不引用上游原文） | 已改 |
| system-prompt-skillify-current-session.md | `skillify` skill 桩化（ant-only） | 已删除 |
| system-reminder-session-continuation.md | `teleport` 已删除（功能剥离） | 已改 |
| system-reminder-usd-budget.md | USD 预算提醒已删除（成本机制移除） | 不变 |

说明：`agent-prompt-claude-guide-agent` 等删除项与上游 `removed_after` 有部分重叠（上游也删了），但删除原因不同——claudium 先删。

## 2. 2.1.87 → 2.1.337 上游有改动（present changed）

| 上游 2.1.87 提示词 | claudium 位置 | 337 对应文件 | 变动量（miss87 / add337） |
|---|---|---|---|
| agent-prompt-agent-hook.md | utils/hooks/execAgentHook.ts | agent-prompt-agent-hook.md | 7 / 2 |
| agent-prompt-auto-mode-rule-reviewer.md | cli/handlers/autoMode.ts | agent-prompt-auto-mode-rule-reviewer.md | 2 / 3 |
| agent-prompt-bash-command-description-writer.md | tools/BashTool/BashTool.tsx | tool-parameter-bash-command-description.md | 0 / 1 |
| agent-prompt-claudemd-creation.md | commands/init.ts | agent-prompt-claude-md-creation.md | 0 / 2 |
| agent-prompt-coding-session-title-generator.md | utils/sessionTitle.ts | agent-prompt-coding-session-title-generator.md | 10 / 18 |
| agent-prompt-conversation-summarization.md | services/compact/prompt.ts | agent-prompt-conversation-summarization.md | 44 / 0 |
| agent-prompt-determine-which-memory-files-to-attach.md | memdir/findRelevantMemories.ts | agent-prompt-determine-which-memory-files-to-attach.md | 3 / 7 |
| agent-prompt-dream-memory-consolidation.md | services/memoryConsolidation/consolidationPrompt.ts | agent-prompt-dream-memory-consolidation.md | 2 / 3 |
| agent-prompt-explore.md | tools/AgentTool/built-in/exploreAgent.ts | agent-prompt-explore.md | 2 / 2 |
| agent-prompt-general-purpose.md | tools/AgentTool/built-in/generalPurposeAgent.ts | agent-prompt-general-purpose.md | 15 / 17 |
| agent-prompt-hook-condition-evaluator.md | utils/hooks/execPromptHook.ts | agent-prompt-hook-condition-evaluator.md | 3 / 8 |
| agent-prompt-plan-mode-enhanced.md | tools/AgentTool/built-in/planAgent.ts | agent-prompt-plan-mode-enhanced.md | 2 / 2 |
| agent-prompt-quick-git-commit.md | commands/commit.ts | agent-prompt-quick-git-commit.md | 9 / 19 |
| agent-prompt-quick-pr-creation.md | commands/commit-push-pr.ts | agent-prompt-quick-pr-creation.md | 12 / 9 |
| agent-prompt-recent-message-summarization.md | services/compact/prompt.ts | agent-prompt-recent-message-summarization.md | 9 / 1 |
| agent-prompt-security-review-slash-command.md | commands/security-review.ts | agent-prompt-security-review-slash-command.md | 2 / 1 |
| data-github-actions-workflow-for-claude-mentions.md | constants/github-app.ts | data-github-actions-workflow-for-claude-mentions.md | 1 / 0 |
| data-github-app-installation-pr-description.md | constants/github-app.ts | data-github-app-installation-pr-description.md | 2 / 2 |
| skill-debugging.md | skills/bundled/debug.ts | skill-debugging.md | 6 / 6 |
| skill-init-claudemd-and-skill-setup-new-version.md | commands/init.ts | skill-init-claude-md-and-skill-setup-new-version.md | 37 / 73 |
| skill-update-claude-code-config.md | skills/bundled/updateConfig.ts | skill-update-claude-code-config.md | 6 / 5 |
| skill-update-config-7-step-verification-flow.md | skills/bundled/updateConfig.ts | skill-update-config-7-step-verification-flow.md | 3 / 2 |
| system-prompt-advisor-tool-instructions.md | tools/AdvisorTool/prompt.ts | system-prompt-advisor-tool-instructions.md | 6 / 6 |
| system-prompt-agent-summary-generation.md | services/AgentSummary/agentSummary.ts | system-prompt-agent-summary-generation.md | 3 / 2 |
| system-prompt-agent-thread-notes.md | constants/prompts.ts | system-prompt-agent-thread-notes.md | 1 / 3 |
| system-prompt-auto-mode.md | utils/messages.ts | system-prompt-auto-mode.md | 2 / 1 |
| system-prompt-avoiding-unnecessary-sleep-commands-part-of-powershell-tool-description.md | tools/PowerShellTool/prompt.ts | system-prompt-avoiding-unnecessary-sleep-commands-part-of-powershell-tool-description.md | 4 / 5 |
| system-prompt-doing-tasks-no-unnecessary-additions.md | constants/prompts.ts | system-prompt-doing-tasks-no-unnecessary-additions.md | 5 / 5 |
| system-prompt-executing-actions-with-care.md | constants/prompts.ts | system-prompt-executing-actions-with-care.md | 0 / 3 |
| system-prompt-fork-usage-guidelines.md | tools/AgentTool/prompt.ts | system-prompt-fork-usage-guidelines.md | 9 / 8 |
| system-prompt-git-status.md | context.ts | system-prompt-git-status.md | 2 / 0 |
| system-prompt-phase-four-of-plan-mode.md | utils/messages.ts | system-prompt-phase-four-of-plan-mode.md | 10 / 7 |
| system-prompt-subagent-delegation-examples.md | tools/AgentTool/prompt.ts | system-prompt-subagent-delegation-examples.md | 3 / 4 |
| system-prompt-system-section.md | constants/prompts.ts | system-prompt-system-section.md | 1 / 0 |
| system-prompt-teammate-communication.md | utils/swarm/teammatePromptAddendum.ts | system-prompt-teammate-communication.md | 2 / 1 |
| system-prompt-worker-instructions.md | skills/bundled/batch.ts | system-prompt-worker-instructions.md | 1 / 2 |
| system-prompt-writing-subagent-prompts.md | tools/AgentTool/prompt.ts | system-prompt-writing-subagent-prompts.md | 12 / 2 |
| system-reminder-btw-side-question.md | utils/sideQuestion.ts | system-reminder-btw-side-question.md | 1 / 2 |
| system-reminder-file-truncated.md | utils/messages.ts | system-reminder-file-truncated.md | 3 / 1 |
| system-reminder-mcp-resource-no-content.md | utils/messages.ts | system-reminder-mcp-resource-no-content.md | 1 / 1 |
| system-reminder-output-style-active.md | utils/messages.ts | system-reminder-output-style-active.md | 1 / 0 |
| system-reminder-plan-file-reference.md | utils/messages.ts | system-reminder-plan-file-reference.md | 1 / 0 |
| system-reminder-plan-mode-is-active-5-phase.md | utils/messages.ts | system-reminder-plan-mode-is-active-5-phase.md | 43 / 0 |
| system-reminder-plan-mode-is-active-subagent.md | utils/messages.ts | system-reminder-plan-mode-is-active-subagent.md | 2 / 2 |
| system-reminder-task-tools-reminder.md | utils/messages.ts | system-reminder-task-tools-reminder.md | 1 / 0 |
| system-reminder-team-coordination.md | utils/messages.ts | system-reminder-team-coordination.md | 6 / 5 |
| system-reminder-todowrite-reminder.md | utils/messages.ts | system-reminder-todowrite-reminder.md | 1 / 0 |
| tool-description-agent-usage-notes.md | tools/AgentTool/prompt.ts | tool-description-agent-usage-notes.md | 23 / 34 |
| tool-description-agent-when-to-launch-subagents.md | tools/AgentTool/prompt.ts | tool-description-agent-when-to-launch-subagents.md | 3 / 1 |
| tool-description-askuserquestion.md | tools/AskUserQuestionTool/prompt.ts | tool-description-askuserquestion.md | 12 / 3 |
| tool-description-bash-maintain-cwd.md | tools/BashTool/prompt.ts | tool-description-bash-maintain-cwd.md | 0 / 1 |
| tool-description-bash-parallel-commands.md | tools/BashTool/prompt.ts | tool-description-powershell.md | 1 / 71 |
| tool-description-bash-sandbox-explain-restriction.md | tools/BashTool/prompt.ts | tool-description-bash-sandbox-explain-restriction.md | 1 / 1 |
| tool-description-bash-sandbox-tmpdir.md | tools/BashTool/prompt.ts | tool-description-bash-sandbox-tmpdir.md | 2 / 2 |
| tool-description-bash-semicolon-usage.md | tools/PowerShellTool/prompt.ts | tool-description-powershell.md | 0 / 71 |
| tool-description-bash-sleep-keep-short.md | tools/PowerShellTool/prompt.ts | tool-description-bash-sleep-keep-short.md | 1 / 1 |
| tool-description-bash-sleep-no-polling-background-tasks.md | tools/PowerShellTool/prompt.ts | tool-description-bash-sleep-no-polling-background-tasks.md | 1 / 1 |
| tool-description-bash-timeout.md | tools/BashTool/prompt.ts | tool-description-bash-timeout.md | 1 / 1 |
| tool-description-croncreate.md | tools/ScheduleCronTool/prompt.ts | tool-description-croncreate.md | 9 / 15 |
| tool-description-edit.md | tools/FileEditTool/prompt.ts | tool-description-edit.md | 2 / 1 |
| tool-description-enterplanmode.md | tools/EnterPlanModeTool/prompt.ts | tool-description-enterplanmode.md | 1 / 1 |
| tool-description-enterworktree.md | tools/EnterWorktreeTool/prompt.ts | tool-description-enterworktree.md | 10 / 20 |
| tool-description-exitplanmode.md | tools/ExitPlanModeTool/prompt.ts | tool-description-exitplanmode.md | 3 / 3 |
| tool-description-exitworktree.md | tools/ExitWorktreeTool/prompt.ts | tool-description-exitworktree.md | 4 / 5 |
| tool-description-grep.md | tools/GrepTool/prompt.ts | tool-description-grep.md | 1 / 1 |
| tool-description-lsp.md | tools/LSPTool/prompt.ts | tool-description-lsp.md | 1 / 4 |
| tool-description-notebookedit.md | tools/NotebookEditTool/prompt.ts | tool-description-notebookedit.md | 6 / 8 |
| tool-description-powershell.md | tools/PowerShellTool/prompt.ts | tool-description-powershell.md | 7 / 38 |
| tool-description-readfile.md | tools/FileReadTool/prompt.ts | tool-description-readfile.md | 5 / 10 |
| tool-description-sendmessagetool-non-agent-teams.md | tools/BriefTool/prompt.ts | tool-description-sendusermessage.md | 1 / 2 |
| tool-description-taskcreate.md | tools/TaskCreateTool/prompt.ts | tool-description-taskcreate.md | 5 / 1 |
| tool-description-toolsearch-second-part.md | tools/ToolSearchTool/prompt.ts | tool-description-toolsearch-second-part.md | 1 / 0 |
| tool-description-webfetch.md | tools/WebFetchTool/prompt.ts | tool-description-webfetch.md | 2 / 2 |
| tool-description-websearch.md | tools/WebSearchTool/prompt.ts | tool-description-websearch.md | 7 / 2 |

## 3. 2.1.87 → 2.1.337 上游已删除（present removed）

| 上游 2.1.87 提示词 | claudium 位置 | 337 匹配（ratio） |
|---|---|---|
| agent-prompt-agent-creation-architect.md | components/agents/generateAgent.ts | - (0.0) |
| agent-prompt-bash-command-prefix-detection.md | utils/bash/commands.ts | - (0.0) |
| agent-prompt-pr-comments-slash-command.md | commands/pr_comments/index.ts | - (0.0) |
| agent-prompt-review-pr-slash-command.md | commands/review.ts | - (0.0) |
| agent-prompt-session-memory-update-instructions.md | services/SessionMemory/prompts.ts | - (0.0) |
| agent-prompt-session-search-assistant.md | utils/agenticSessionSearch.ts | - (0.0) |
| agent-prompt-update-magic-docs.md | services/MagicDocs/prompts.ts | - (0.0) |
| agent-prompt-verification-specialist.md | tools/AgentTool/built-in/verificationAgent.ts | - (0.0) |
| agent-prompt-webfetch-summarizer.md | tools/WebFetchTool/prompt.ts | - (0.0) |
| agent-prompt-worker-fork-execution.md | tools/AgentTool/forkSubagent.ts | - (0.0) |
| data-session-memory-template.md | services/SessionMemory/prompts.ts | - (0.0) |
| skill-create-verifier-skills.md | commands/init-verifiers.ts | - (0.0) |
| skill-loop-slash-command.md | skills/bundled/loop.ts | - (0.41) |
| skill-simplify.md | skills/bundled/simplify.ts | - (0.0) |
| system-prompt-agent-memory-instructions.md | components/agents/generateAgent.ts | - (0.0) |
| system-prompt-doing-tasks-minimize-file-creation.md | constants/prompts.ts | - (0.0) |
| system-prompt-doing-tasks-no-premature-abstractions.md | constants/prompts.ts | - (0.25) |
| system-prompt-doing-tasks-no-time-estimates.md | constants/prompts.ts | - (0.0) |
| system-prompt-doing-tasks-read-before-modifying.md | constants/prompts.ts | - (0.0) |
| system-prompt-output-efficiency.md | constants/prompts.ts | - (0.0) |
| system-prompt-scratchpad-directory.md | constants/prompts.ts | - (0.0) |
| system-prompt-team-memory-content-display.md | utils/claudemd.ts | - (0.0) |
| system-prompt-tool-execution-denied.md | utils/messages.ts | - (0.0) |
| system-prompt-tool-usage-create-files.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-delegate-exploration.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-direct-search.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-edit-files.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-read-files.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-reserve-bash.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-search-content.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-search-files.md | constants/prompts.ts | - (0.0) |
| system-prompt-tool-usage-skill-invocation.md | constants/prompts.ts | - (0.0) |
| system-reminder-file-modified-by-user-or-linter.md | utils/messages.ts | - (0.0) |
| system-reminder-invoked-skills.md | utils/messages.ts | - (0.0) |
| system-reminder-malware-analysis-after-read-tool-call.md | tools/FileReadTool/FileReadTool.ts | - (0.0) |
| system-reminder-mcp-resource-no-displayable-content.md | utils/messages.ts | - (0.0) |
| system-reminder-plan-mode-is-active-iterative.md | utils/messages.ts | - (0.11) |
| system-reminder-verify-plan-reminder.md | utils/messages.ts | - (0.0) |
| tool-description-bash-git-commit-and-pr-creation-instructions.md | tools/BashTool/prompt.ts | - (0.29) |
| tool-description-bash-no-newlines.md | tools/BashTool/prompt.ts | - (0.0) |
| tool-description-bash-sandbox-adjust-settings.md | tools/BashTool/prompt.ts | - (0.0) |
| tool-description-bash-sandbox-mandatory-mode.md | tools/BashTool/prompt.ts | - (0.0) |
| tool-description-bash-sandbox-no-exceptions.md | tools/BashTool/prompt.ts | - (0.0) |
| tool-description-bash-sandbox-user-permission-prompt.md | tools/BashTool/prompt.ts | - (0.0) |
| tool-description-bash-sequential-commands.md | tools/BashTool/prompt.ts | - (0.0) |
| tool-description-bash-working-directory.md | tools/BashTool/prompt.ts | - (0.0) |
| tool-description-sendmessagetool.md | tools/SendMessageTool/prompt.ts | - (0.31) |
| tool-description-skill.md | tools/SkillTool/prompt.ts | - (0.0) |
| tool-description-sleep.md | tools/SleepTool/prompt.ts | - (0.0) |
| tool-description-teamdelete.md | tools/TeamDeleteTool/prompt.ts | - (0.0) |
| tool-description-teammatetool.md | tools/TeamCreateTool/prompt.ts | - (0.01) |

## 4. 基线即不存在（absent）

| 上游 2.1.87 提示词 | 2.1.337 状态 | 说明 |
|---|---|---|
| agent-prompt-security-monitor-for-autonomous-agent-actions-first-part.md | 已改 | 自主 agent 安全监控未带入 |
| agent-prompt-security-monitor-for-autonomous-agent-actions-second-part.md | 已删除 | 自主 agent 安全监控未带入 |
| data-agent-sdk-patterns-python.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-agent-sdk-patterns-typescript.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-agent-sdk-reference-python.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-agent-sdk-reference-typescript.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-c.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-curl.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-go.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-java.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-php.md | 已改 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-python.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-ruby.md | 已改 | claude-api skill 数据随 skill 一并移除 |
| data-claude-api-reference-typescript.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-claude-model-catalog.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-files-api-reference-python.md | 已改 | claude-api skill 数据随 skill 一并移除 |
| data-files-api-reference-typescript.md | 已改 | claude-api skill 数据随 skill 一并移除 |
| data-http-error-codes-reference.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-live-documentation-sources.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-message-batches-api-reference-python.md | 已改 | claude-api skill 数据随 skill 一并移除 |
| data-prompt-caching-design-optimization.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-streaming-reference-python.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-streaming-reference-typescript.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-tool-use-concepts.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-tool-use-reference-python.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| data-tool-use-reference-typescript.md | 已删除 | claude-api skill 数据随 skill 一并移除 |
| skill-build-with-claude-api.md | 已删除 |  |
| skill-verify-cli-changes-example-for-verify-skill.md | 已改 | verify skill 仅 ant 构建启用，已移除/桩化 |
| skill-verify-serverapi-changes-example-for-verify-skill.md | 已改 | verify skill 仅 ant 构建启用，已移除/桩化 |
| skill-verify-skill.md | 已删除 | verify skill 仅 ant 构建启用，已移除/桩化 |
| system-prompt-context-compaction-summary.md | 不变 | SDK 续写摘要提示未带入 |
| system-reminder-hook-stopped-continuation-prefix.md | 已删除 |  |
| system-reminder-hook-success.md | 不变 |  |
| system-reminder-memory-file-contents.md | 不变 |  |
| system-reminder-nested-memory-contents.md | 已改 |  |
| system-reminder-ultraplan-mode.md | 已改 | ultraplan 远程规划未带入 |
| tool-description-bash-sandbox-evidence-unix-socket-errors.md | 不变 |  |
| tool-description-computer.md | 不变 | computer-use / teach 工具未带入 |
| tool-description-request_teach_access-part-of-teach-mode.md | 已删除 | computer-use / teach 工具未带入 |
| tool-parameter-computer-action.md | 不变 | computer-use / teach 工具未带入 |

## 5. 上游 2.1.87 → 2.1.337 文本未变（present same）

以下提示词 337 与 87 文本一致，claudium 沿用即可：

- `agent-prompt-batch-slash-command.md` → `skills/bundled/batch.ts`
- `system-prompt-description-part-of-memory-instructions.md` → `memdir/memoryTypes.ts`
- `system-prompt-doing-tasks-ambitious-tasks.md` → `constants/prompts.ts`
- `system-prompt-doing-tasks-help-and-feedback.md` → `constants/prompts.ts`
- `system-prompt-doing-tasks-no-compatibility-hacks.md` → `constants/prompts.ts`
- `system-prompt-doing-tasks-no-unnecessary-error-handling.md` → `constants/prompts.ts`
- `system-prompt-doing-tasks-security.md` → `constants/prompts.ts`
- `system-prompt-doing-tasks-software-engineering-focus.md` → `constants/prompts.ts`
- `system-prompt-hooks-configuration.md` → `skills/bundled/updateConfig.ts`
- `system-prompt-how-to-use-the-sendusermessage-tool.md` → `tools/BriefTool/prompt.ts`
- `system-prompt-learning-mode-insights.md` → `constants/outputStyles.ts`
- `system-prompt-learning-mode.md` → `constants/outputStyles.ts`
- `system-prompt-memory-description-of-user-feedback.md` → `memdir/memoryTypes.ts`
- `system-prompt-one-of-six-rules-for-using-sleep-command.md` → `tools/BashTool/prompt.ts`
- `system-prompt-option-previewer.md` → `tools/AskUserQuestionTool/prompt.ts`
- `system-prompt-parallel-tool-call-note-part-of-tool-usage-policy.md` → `constants/prompts.ts`
- `system-prompt-tone-and-style-code-references.md` → `constants/prompts.ts`
- `system-prompt-tone-and-style-concise-output-short.md` → `constants/prompts.ts`
- `system-prompt-tool-usage-subagent-guidance.md` → `constants/prompts.ts`
- `system-prompt-tool-usage-task-management.md` → `constants/prompts.ts`
- `system-reminder-agent-mention.md` → `utils/messages.ts`
- `system-reminder-compact-file-reference.md` → `utils/messages.ts`
- `system-reminder-exited-plan-mode.md` → `utils/messages.ts`
- `system-reminder-file-exists-but-empty.md` → `tools/FileReadTool/FileReadTool.ts`
- `system-reminder-file-opened-in-ide.md` → `utils/messages.ts`
- `system-reminder-file-shorter-than-offset.md` → `tools/FileReadTool/FileReadTool.ts`
- `system-reminder-hook-additional-context.md` → `utils/messages.ts`
- `system-reminder-hook-blocking-error.md` → `utils/messages.ts`
- `system-reminder-hook-stopped-continuation.md` → `utils/messages.ts`
- `system-reminder-lines-selected-in-ide.md` → `utils/messages.ts`
- `system-reminder-new-diagnostics-detected.md` → `utils/messages.ts`
- `system-reminder-plan-mode-re-entry.md` → `utils/messages.ts`
- `system-reminder-team-shutdown.md` → `cli/print.ts`
- `system-reminder-token-usage.md` → `utils/messages.ts`
- `tool-description-askuserquestion-preview-field.md` → `tools/AskUserQuestionTool/prompt.ts`
- `tool-description-bash-alternative-communication.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-alternative-content-search.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-alternative-edit-files.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-alternative-file-search.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-alternative-read-files.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-alternative-write-files.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-built-in-tools-note.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-git-avoid-destructive-ops.md` → `tools/PowerShellTool/prompt.ts`
- `tool-description-bash-git-never-skip-hooks.md` → `tools/PowerShellTool/prompt.ts`
- `tool-description-bash-git-prefer-new-commits.md` → `tools/PowerShellTool/prompt.ts`
- `tool-description-bash-overview.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-prefer-dedicated-tools.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-quote-file-paths.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-default-to-sandbox.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-evidence-access-denied.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-evidence-list-header.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-evidence-network-failures.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-evidence-operation-not-permitted.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-failure-evidence-condition.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-no-sensitive-paths.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-per-command.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-response-header.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sandbox-retry-without-sandbox.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-sleep-run-immediately.md` → `tools/PowerShellTool/prompt.ts`
- `tool-description-bash-sleep-use-check-commands.md` → `tools/BashTool/prompt.ts`
- `tool-description-bash-verify-parent-directory.md` → `tools/BashTool/prompt.ts`
- `tool-description-tasklist-teammate-workflow.md` → `tools/TaskListTool/prompt.ts`
- `tool-description-todowrite.md` → `tools/TodoWriteTool/prompt.ts`
- `tool-description-write.md` → `tools/FileWriteTool/prompt.ts`

