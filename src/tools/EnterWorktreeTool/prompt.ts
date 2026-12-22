export function getEnterWorktreeToolPrompt(): string {
  return `Use this tool ONLY when the user explicitly asks to work in a worktree. This tool creates an isolated git worktree (or switches into an existing one) and switches the current session into it.

## When to Use

- The user explicitly says "worktree" (e.g., "start a worktree", "work in a worktree", "create a worktree", "use a worktree", "switch to the worktree at <path>")

## When NOT to Use

- The user asks to create a branch, switch branches, or work on a different branch but did not mention a worktree — use git commands instead
- The user asks to fix a bug or work on a feature — use normal git workflow unless they specifically mention worktrees
- Never use this tool unless the user explicitly mentions "worktree"

## Requirements

- Must be in a git repository, OR have WorktreeCreate/WorktreeRemove hooks configured in settings.json
- Must not already be in a worktree session
- When using \`path\`, that path must be an existing linked worktree of the current repository

## Behavior

- In a git repository: creates a new git worktree inside \`.claude/worktrees/\` with a new branch based on the worktree base ref setting (origin default branch by default, or HEAD when configured)
- Outside a git repository: delegates to WorktreeCreate/WorktreeRemove hooks for VCS-agnostic isolation
- With \`path\`: switches the session into an existing worktree of the current repository instead of creating one
- Switches the session's working directory to the target worktree
- Use ExitWorktree to leave the worktree mid-session (keep or remove). On session exit, if still in the worktree, the user will be prompted to keep or remove it

## Parameters

- \`name\` (optional): A name for a new worktree. If not provided, a random name is generated. Mutually exclusive with \`path\`.
- \`path\` (optional): Path to an existing worktree of the current repository to switch into. Mutually exclusive with \`name\`.
`
}
