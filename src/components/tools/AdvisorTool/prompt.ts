// Advisor preference setting type.
//
// The canonical definition lives in src/tools/AdvisorTool/prompt.ts; this
// module re-exports it from the components/tools path that
// src/components/Settings/Config.tsx imports. Kept local (not a re-export) so
// it doesn't depend on the tool implementation module.

export type AdvisorPreference = 'prefer' | 'default' | 'atUserDemand'
