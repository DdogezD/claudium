// Bugfix for corepack auto-pinning, which adds yarnpkg to peoples' package.jsons
// eslint-disable-next-line custom-rules/no-top-level-side-effects
process.env.COREPACK_ENABLE_AUTO_PIN = '0';

/**
 * Bootstrap entrypoint - checks for special flags before loading the full CLI.
 * All imports are dynamic to minimize module evaluation for fast paths.
 * Fast-path for --version has zero imports beyond this file.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);

  // Fast-path for --version/-v: zero module loading needed
  if (args.length === 1 && (args[0] === '--version' || args[0] === '-v' || args[0] === '-V')) {
    // MACRO.VERSION is inlined at build time
    // biome-ignore lint/suspicious/noConsole:: intentional console output
    console.log(`${MACRO.VERSION} (Claudium)`);
    return;
  }

  // For all other paths, load the startup profiler
  const {
    profileCheckpoint
  } = await import('../utils/startupProfiler.js');
  profileCheckpoint('cli_entry');

  // Fast-path for --worktree --tmux: exec into tmux before loading full CLI
  const hasTmuxFlag = args.includes('--tmux') || args.includes('--tmux=classic');
  if (hasTmuxFlag && (args.includes('-w') || args.includes('--worktree') || args.some(a => a.startsWith('--worktree=')))) {
    profileCheckpoint('cli_tmux_worktree_fast_path');
    const {
      enableConfigs
    } = await import('../utils/config.js');
    enableConfigs();
    const {
      isWorktreeModeEnabled
    } = await import('../utils/worktreeModeEnabled.js');
    if (isWorktreeModeEnabled()) {
      const {
        execIntoTmuxWorktree
      } = await import('../utils/worktree.js');
      const result = await execIntoTmuxWorktree(args);
      if (result.handled) {
        return;
      }
      // If not handled (e.g., error), fall through to normal CLI
      if (result.error) {
        const {
          exitWithError
        } = await import('../utils/process.js');
        exitWithError(result.error);
      }
    }
  }

  // Claudium has no built-in updater (the self-update path was stripped):
  // point `--update` / `--upgrade` at the installer instead of falling
  // through to the interactive REPL with "update" parsed as a prompt.
  if (args.length === 1 && (args[0] === '--update' || args[0] === '--upgrade')) {
    // biome-ignore lint/suspicious/noConsole:: intentional console output
    console.log(
      'Claudium updates by re-running the installer:\n' +
        '  curl -fsSL https://raw.githubusercontent.com/DdogezD/claudium/main/install.sh | bash',
    );
    return;
  }

  // Commander only registers `--tmux` as a flag, so `--tmux=classic` (advertised
  // in the help text) would be rejected as an unknown option. Normalize it to
  // `--tmux`; the worktree fast-path above already handled the classic pairing.
  if (args.includes('--tmux=classic')) {
    const idx = args.indexOf('--tmux=classic');
    args[idx] = '--tmux';
    process.argv = [process.argv[0]!, process.argv[1]!, ...args];
  }

  // --bare: set SIMPLE early so gates fire during module eval / commander
  // option building (not just inside the action handler).
  if (args.includes('--bare')) {
    process.env.CLAUDE_CODE_SIMPLE = '1';
  }

  // --safe-mode: set safe-mode env early so gates fire during module eval /
  // commander option building. Never sets CLAUDE_CODE_SIMPLE.
  if (args.includes('--safe-mode') || process.env.CLAUDE_CODE_SAFE_MODE) {
    const {
      ensureSafeModeEnv
    } = await import('../utils/envUtils.js');
    ensureSafeModeEnv();
  }

  // No special flags detected, load and run the full CLI
  const {
    startCapturingEarlyInput
  } = await import('../utils/earlyInput.js');
  startCapturingEarlyInput();
  profileCheckpoint('cli_before_main_import');
  const {
    main: cliMain
  } = await import('../main.js');
  profileCheckpoint('cli_after_main_import');
  await cliMain();
  profileCheckpoint('cli_after_main_complete');
}

// eslint-disable-next-line custom-rules/no-top-level-side-effects
void main();
