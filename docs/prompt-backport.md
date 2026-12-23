# 上游提示词回搬计划（2.1.87 → 2.1.337）

claudium 以 Claude Code 2.1.87 为基线（首个提交 `4b9d30f`）。本页记录：

1. 哪些提示词差异属于 claudium 自有改动（不要被回搬覆盖）；
2. 回搬目标与过滤规则；
3. Wave A / B / C 的修改范围。

逐条映射表见 [`prompt-backport-map.md`](./prompt-backport-map.md)。

## 1. 属于 claudium 的更改

去品牌化与功能剥离是本 fork 的既定改动，回搬时必须保留：

- **品牌词**：`Claude Code` / `Claude` → `${PRODUCT_NAME}`（渲染为 Claudium）或按语境改为 `the assistant`；示例中的 CLI 命令用 `claudium`。
- **删除的上游身份**：`anthropics/claude-code`、`claude.ai/code`、`claude-plugins-official`、`Claude Code has an official ...`、`#claude-code-feedback` 等。
- **清空的安全政策文本**：`constants/cyberRiskInstruction.ts` 保持空字符串。
- **功能剥离**（对应提示词已删/桩化，回搬时跳过）：
  - `teleport` / remote sessions（session continuation、session title & branch）
  - `claudeInChrome`（Chrome 浏览器自动化）
  - `/insights`
  - `PromptSuggestion`
  - `claudeCodeGuideAgent`
  - `statuslineSetup`
  - `scheduleRemoteAgents`
  - `claudeApi` skill、`claudeApi` 数据内容、`verify` skill（ant-only）
  - `skillify`（ant-only，已桩化）
  - `stuck`（ant-only，已桩化）
  - 远程 control / OAuth / 计费 / 遥测（含 `system-reminder-usd-budget`）
- **claudium 自有配置文案**：`modelProfiles.*`、domain rules（webSearch allowlist/blocklist、sandbox network、WebFetch domain rules）、`antiRepetition` / `antiLoop`、`auxiliary effort`、`--bare` 帮助文本等。
- **保留的原上游内容**：`CLAUDE.md` 字面量、`~/.claude` 路径、`claude` 相关文件名不做品牌替换。

## 2. 回搬目标与规则

- **目标版本**：`v2.1.337`（最后一个完整提示词目录；2.1.339 起为部分重建）。源文件位于 `/tmp/cc337/system-prompts/`（上游仓库 `~/Projects/claude-code-system-prompts`）。
- **只搬 claudium 实际有对应功能/工具/参数的内容**；工具不支持某参数时不要只改文案（需先同步 schema/实现，否则跳过）。
- **同一节取最新完整文案**，不叠加多个版本。
- **保留原版分节、编号判定、正反例和流程**；只改必要规则与冲突例子，不压成短版。
- **不要移动或重排 `SYSTEM_PROMPT_DYNAMIC_BOUNDARY`**，不改 `systemPromptSection` 名称与位置；静态段仍放在边界之前，动态段仍在之后。
- 全局匹配模式（placeholder 归一 + 品牌词通配 + 句子级匹配）下的分类：present 189（same 64 / changed 74 / removed 51）、ours-changed 19、absent 40。

## 3. 回搬波次

### Wave A — 核心 system prompt（`src/constants/prompts.ts`）

取自 2.1.337 的以下文件：

- `system-prompt-harness-instructions.md` → 重构 `getSimpleSystemSection()` 为 `# Harness`（采用 337 的 5 条 Project 符号；未解析变量处保留 claudium 现有对应句）。
- `system-prompt-outcome-first-communication-style.md`（2.1.315）→ 替换 `getOutputEfficiencySection()`：标题改为 `# Communicating with the user`；变量 `IS_TEXT_OUTPUT_VISIBLE_TO_USER` 取 `true`；`FINAL_TEXT_MESSAGE_GUIDANCE` 未知，省略该插值，保留其余段落。
- `system-prompt-executing-actions-with-care.md` → 在 `getActionsSection()` 补入 337 新增的 3 句（可逆优先、git status 前检查、提交前检查敏感文件）。
- `system-prompt-doing-tasks-no-unnecessary-additions.md` → 合并 337 的 no-unnecessary-additions 文本，删除已被合并的 `codeStyleSubitems` 第 3 条（no-premature-abstractions）；保持 no-unnecessary-error-handling / compatibility hacks 等不变。
- `system-prompt-prefer-editing-existing-files.md` → 将旧的长句替换为 337 的短句。
- 移除 337 已删除的 `no-time-estimates`、`read-before-modifying`（doing-tasks 剩余项按 337 保留）。
- `getUsingYourToolsSection()`：采用 337 的 "Prefer dedicated file/search tools..." 思路；保留 337 仍存在的 task-management 与 skill shorthand 文案（检查 337 对应文件）；`getSimpleToneAndStyleSection()` 保留 emoji / colon / concise 等（337 仍有对应文件），文件引用句移入 Harness 避免重复。
- 更新 `src/constants/modelIdentity.cases.ts` 中仍断言旧文案的断言（例如旧 `Don't add features, refactor code, or make "improvements"...`、旧 dedicated tools 句），改为新文案对应的断言；不得放宽品牌/身份约束。

### Wave B — 子代理 / 计划 / 压缩 / 记忆 / 命令技能

- `system-prompt-writing-subagent-prompts.md` → `tools/AgentTool/prompt.ts`：采用 337 的条件文案（`Any agent other than a fork starts with zero context.`），保留 claudium fork 机制（省略 `subagent_type` 触发 fork，337 写 `pass subagent_type: "fork"`，这里按实现保留）。
- `system-prompt-fork-usage-guidelines.md`：采用 337 新版（删除“用户可要求查看进度”的例外；保留 DON'T PEEK/RACE 及 Writing a fork prompt）。
- `agent-prompt-explore.md` / `agent-prompt-plan-mode-enhanced.md`：337 将 Bash 换为 Shell 工具名并加 Windows 分支；claudium 只有 BashTool，保持 Bash 分支等价的现有文本，不引入不存在工具名。
- `agent-prompt-conversation-summarization.md` / `agent-prompt-recent-message-summarization.md` → `services/compact/prompt.ts`：补入 337 的安全相关指令保留句（`Preserve any security-relevant instructions or constraints verbatim...`），同步 base/partial 变体。
- `agent-prompt-determine-which-memory-files-to-attach.md` → `memdir/findRelevantMemories.ts`：采用 337 的保守选择规则（[user]/[project]、不重复选入），仅在 claudium 侧Query结构支持时加入；不引入不支持的状态。
- `agent-prompt-dream-memory-consolidation.md` → `services/memoryConsolidation/consolidationPrompt.ts`：采用 337 移除 `logs/YYYY/...` 布局后的措辞（claudium 仍支持 `logs/`/`sessions/` 则保留对应行），加入 memory format 说明。
- `agent-prompt-auto-mode-rule-reviewer.md` → `cli/handlers/autoMode.ts`：claudium 无 `hard_deny` 类别，仅采用 337 对 `soft_deny` 的描述？——claudium 规则类别仍是三类，保持不变，跳过 337 新增的 hard_deny（功能不存在）。
- `skill-debugging.md` → `skills/bundled/debug.ts`：337 仅把 `claude --debug` 等变量化；保留 claudium 的 `claudium --debug` 去品牌文本，不引入 `CLAUDE_CODE_GUIDE_SUBAGENT_NAME`（功能已删）。
- `skills/bundled/updateConfig.ts`：保留 claudium 的 domain rules/modelProfiles/antiRepeat 段与去品牌；采纳 337 对 hook handoff 的措辞变化中不依赖 `/hooks` 的部分（claudium 有 /hooks 命令则保留），并同步 `/config` 相关的措辞（337 把 Config Tool 改为 `/config` 命令示例——claudium 支持 Config tool，需按实际能力选择）。
- `commands/init.ts`：保留 claudium 去品牌与 marketplace 泛化；采纳 337 Phase 0（检查已有 CLAUDE.md）/ primer / Q1/Q2 分离 等流程变化（不引入 `claude-plugins-official`，不引入不存在的 `/plugin install ...` 上游示例）。
- `commands/commit.ts` / `commands/commit-push-pr.ts`：采用 337 的 git safety / 提交/PR 措辞增量（如禁止 `git add -A`、remote 说明、secrets 检查），保留 claudium 已有去品牌与 reviewer 约定。
- `commands/security-review.ts`：337 仅把 allowed-tools 变量化，无行为变化，跳过或只保留现有。
- `system-reminder-plan-mode-is-active-*` / `system-reminder-task-tools-reminder` / `system-reminder-output-style-active` / `system-reminder-plan-file-reference` / `system-reminder-team-coordination`（`utils/messages.ts`）：按 337 的句子级增量更新；不引入已删除功能（ultraplan 等）。`system-prompt-phase-four-of-plan-mode.md` 如 337 文本与 claudium 的 `PLAN_PHASE4_*` 常量一致则不改。
- `system-prompt-worker-instructions.md` → `skills/bundled/batch.ts`：337 将 simplify 换为 code-review；claudium 是否有 code-review skill/命令？若不存在，保留 simplify 或跳过（不引用不存在技能）。
- `system-reminder-btw-side-question.md` → `utils/sideQuestion.ts`：补 337 新句（`Do NOT write tool calls or tool output as text...`），保留现有该节其余内容。

### Wave C — 工具描述（仅 claudium 仍有且参数一致的）

- `tool-description-notebookedit.md` → `tools/NotebookEditTool/prompt.ts`：claudium 实现已用 `cell_id`/`edit_mode`，现有 prompt 仍是 2.1.87 旧文案（cell_number），按 337 全文替换为与 schema 一致的描述。
- `tool-description-exitworktree.md` → `tools/ExitWorktreeTool/prompt.ts`：只在 claudium 实现确实按分支/工作副本行为一致时采用 337 的补充措辞；否则保留。
- `tool-description-powershell.md` → `tools/PowerShellTool/prompt.ts`：采用 337 新增的 Unix→PowerShell 对照、错误处理、交互式命令、secret 警告等适用章节，解析占位符（`MAX_TIMEOUT_MS_FN` → 使用现有 `getMaxTimeoutMs()` 表达式）。
- `tool-description-readfile.md` → `tools/FileReadTool/prompt.ts`：只采纳与实现一致的句子（目录列举改为 registered shell tool 等）；PDF 新措辞依赖 `USE_PDF_TEXT_FOR_LONG_FILES`/`CAN_READ_PDF_FILES_FN(MODEL_ID)` 且 claudium `pages` 行为不同，**保留现有 PDF 文本**。
- `tool-description-websearch.md` → `tools/WebSearchTool/prompt.ts`：337 默认分支（citations 未启用）去掉 `, including links as markdown hyperlinks`，其余 Sources 段保持；不加未定义的 quoting 变量。
- `tool-description-webfetch.md` → `tools/WebFetchTool/prompt.ts`：337 缓存改为通用措辞（claudium 实际 15 分钟，可写 15-minute 或保留现句）；若实现拒绝无点主机名则加入 localhost 句，否则保留。
- `tool-description-bash-*.md` → `tools/BashTool/prompt.ts`：采用 maintain-cwd 的新句（`never prepend cd ... to a git command`）、timeout 的 `for a foreground command`；检查 parallel/semicolon/sequential/working-directory 是否与现有实现一致，避免与已有句子重复。
- `tool-description-grep.md` → `tools/GrepTool/prompt.ts`：337 的差异是把 Task tool 句改为条件且加了 compact 变体；claudium 已有 `AGENT_TOOL_NAME` 等价句，保持不变。
- `tool-description-edit.md` / `tool-description-write.md` / `tool-description-lsp.md` / `tool-description-taskcreate.md` / `tool-description-toolsearch-second-part.md` / `tool-description-enterplanmode.md` / `tool-description-exitplanmode.md`：逐项核对 337 差异，只采纳与 claudium 参数/实现一致且有意义的文本；LSP 的 `query` 参数 claudium schema 未支持（硬编码空串），**不要**加入该句。
- 不搬：`tool-description-sleep.md`、`tool-description-teammatetool.md`、`tool-description-teamdelete.md`、`tool-description-skill.md`、`tool-description-enterworktree.md` 等 337 大改/删除的项若依赖新增字段或 claudium 已不同实现，跳过并记录原因。
- 品牌规则同 Wave A/B；不得改变工具行为与 schema。

## 4. 验证

- `bun x tsc --noEmit`
- `bun test`（`tests/modelIdentity.cases.ts` 经子进程隔离运行；如有旧文案断言需同步更新）
- `git diff --check`
- `bun run build`

不提交、不推送；完成后由用户确认再 commit。
