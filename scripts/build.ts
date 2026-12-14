import { chmodSync, existsSync, mkdirSync } from 'fs'
import { dirname } from 'path'

const pkg = await Bun.file(new URL('../package.json', import.meta.url)).json() as {
  name: string
  version: string
}

const args = process.argv.slice(2)
// Both `build` and `compile` produce a standalone executable; --compile only
// selects the dist/ output path, matching the original script's behaviour.
const compile = args.includes('--compile')
// React compiler memoization on by default; pass --no-react-compiler to disable
// (and the feature-constant folding still runs, since Bun.build has no
// --feature equivalent in its JS API).
const reactCompiler = !args.includes('--no-react-compiler')

const defaultFeatures = [
  'AGENT_MEMORY_SNAPSHOT',
  'AGENT_TRIGGERS',
  'AWAY_SUMMARY',
  'BASH_CLASSIFIER',
  'BUILTIN_EXPLORE_PLAN_AGENTS',
  'CACHED_MICROCOMPACT',
  'COMPACTION_REMINDERS',
  'EXTRACT_MEMORIES',
  'HISTORY_PICKER',
  'HOOK_PROMPTS',
  'KAIROS_BRIEF',
  'KAIROS_CHANNELS',
  'LODESTONE',
  'MCP_RICH_OUTPUT',
  'MESSAGE_ACTIONS',
  'NATIVE_CLIPBOARD_IMAGE',
  'NEW_INIT',
  'POWERSHELL_AUTO_MODE',
  'PROMPT_CACHE_BREAK_DETECTION',
  'QUICK_SEARCH',
  'SHOT_STATS',
  'TEAMMEM',
  'TOKEN_BUDGET',
  'TREE_SITTER_BASH',
  'TREE_SITTER_BASH_SHADOW',
  'UNATTENDED_RETRY',
  'VERIFICATION_AGENT',
]
const featureSet = new Set(defaultFeatures)
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i]
  if (arg === '--feature' && args[i + 1]) {
    featureSet.add(args[i + 1]!)
    i += 1
    continue
  }
  if (arg.startsWith('--feature=')) {
    featureSet.add(arg.slice('--feature='.length))
  }
}

const outfile = compile ? './dist/claudium-cli' : './claudium-cli'
const buildTime = new Date().toISOString()

mkdirSync(dirname(outfile), { recursive: true })

const externals = ['modifiers-napi']

const defines = {
  'process.env.USER_TYPE': JSON.stringify('external'),
  'process.env.CLAUDE_CODE_FORCE_FULL_LOGO': JSON.stringify('true'),
  'process.env.NODE_ENV': JSON.stringify('development'),
  'process.env.CLAUDE_CODE_EXPERIMENTAL_BUILD': JSON.stringify('true'),
  'process.env.CLAUDE_CODE_VERIFY_PLAN': JSON.stringify('false'),
  'MACRO.VERSION': JSON.stringify(pkg.version),
  'MACRO.BUILD_TIME': JSON.stringify(buildTime),
  'MACRO.PACKAGE_URL': JSON.stringify(pkg.name),
  'MACRO.NATIVE_PACKAGE_URL': 'undefined',
  'MACRO.VERSION_CHANGELOG': JSON.stringify('https://github.com/DdogezD/claudium'),
} as const

// Bun.build's JS API (required for the Babel plugin) has no --feature option:
// `feature()` always folds to false. Fold it to the configured constants here
// so the same set of features the CLI would enable stays enabled.
function featureFoldPlugin() {
  return {
    visitor: {
      CallExpression(path: any) {
        const callee = path.node.callee
        const arg0 = path.node.arguments?.[0]
        if (
          callee?.type === 'Identifier' &&
          callee.name === 'feature' &&
          arg0?.type === 'StringLiteral'
        ) {
          path.replaceWith({
            type: 'BooleanLiteral',
            value: featureSet.has(arg0.value),
          })
        }
      },
    },
  }
}

// Babel always runs so feature() folding works regardless of the React
// compiler switch — only the React compiler pass is optional.
const babel = await import('@babel/core')
const reactCompilerPlugin = reactCompiler
  ? (await import('babel-plugin-react-compiler')).default
  : null

const result = await Bun.build({
  entrypoints: ['./src/entrypoints/cli.tsx'],
  target: 'bun',
  format: 'esm',
  minify: true,
  bytecode: true,
  packages: 'bundle',
  conditions: ['bun'],
  external: externals,
  define: defines,
  compile: { outfile },
  plugins: [
    {
      name: 'claudium-transform',
      setup(build) {
        // .ts and .tsx both use feature(); fold the constants for every source
        // file. Only .tsx additionally runs through the React compiler.
        build.onLoad({ filter: /\.(ts|tsx)$/ }, async args => {
          // Let Bun handle its own virtual/generated modules untouched.
          if (args.path.includes('node_modules')) return undefined
          const source = await Bun.file(args.path).text()
          const isTsx = args.path.endsWith('.tsx')
          const loader = isTsx ? 'tsx' : 'ts'
          const transformed = await babel.transformAsync(source, {
            filename: args.path,
            // .ts must not enable jsx or Babel reads generic arrows (`<T>(x)`)
            // as JSX. The React compiler only applies to JSX components.
            parserOpts: {
              plugins: isTsx
                ? ['jsx', 'typescript', 'decorators-legacy']
                : ['typescript', 'decorators-legacy'],
            },
            plugins: [
              featureFoldPlugin() as any,
              ...(isTsx && reactCompiler && reactCompilerPlugin
                ? [[reactCompilerPlugin, {}] as [any, any]]
                : []),
            ],
            // Always emit compact output. This is a build middleware: Bun
            // parses the result again and does the final codegen, so Babel's
            // pretty-printing is wasted work. It also sidesteps the default
            // `compact: 'auto'` "deoptimised … exceeds 500KB" note for big
            // files (main.tsx).
            compact: true,
            configFile: false,
            babelrc: false,
            sourceMaps: false,
          })
          return {
            contents: transformed?.code ?? source,
            // Babel keeps TS annotations and JSX; let Bun erase types and
            // lower JSX exactly as it would for an untransformed file.
            loader,
          }
        })
      },
    },
  ],
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

if (existsSync(outfile)) {
  chmodSync(outfile, 0o755)
}

console.log(`Built ${outfile}`)
