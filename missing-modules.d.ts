// Ambient declarations for native modules that exist upstream but were trimmed
// from this snapshot. They are optional add-ons reached only from guarded
// dynamic imports, so they are absent at runtime and the bundler
// dead-code-eliminates the import sites. Declaring them keeps tsc from
// inventing wrong shapes while the real code path compiles.

declare module 'image-processor-napi' {
  const mod: any
  export = mod
}
declare module 'audio-capture-napi' {
  const mod: any
  export = mod
}
declare module 'url-handler-napi' {
  const mod: any
  export = mod
}

// Markdown documents imported as bundled skill text (Bun inlines them).
declare module '*.md' {
  const content: string
  export default content
}
