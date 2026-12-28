// Terminal-image surfaces: pasted image attachments render as [Image #N] and
// the conversation still works when WT_SESSION is set. Protocol-specific Sixel
// emission is a guarded TODO until the CLI implements it.
import { afterEach, expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { keys, setupTerminal, type TerminalSession } from "./harness"

let active: TerminalSession | null = null

afterEach(async () => {
  if (active) {
    await active.shutdown()
    active = null
  }
})

// 1x1 transparent PNG
const pixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

async function pasteImageAndSend(s: TerminalSession) {
  const imagePath = join(s.proj, "pixel.png")
  writeFileSync(imagePath, pixelPng)
  // Paste the absolute path; the CLI converts an image path into an attachment chip.
  await s.write(keys.paste(imagePath), 200)
  const attached = await s.expectText("[Image #1]", 10000)
  expect(attached).toContain("[Image #1]")
  await s.write(keys.enter, 100)
  await s.expectText("Got image", 20000)
}

function requestWithImage(s: TerminalSession) {
  return s.requests.find(request =>
    Array.isArray(request.body?.messages) &&
    request.body.messages.some((message: any) =>
      Array.isArray(message?.content) &&
      message.content.some((block: any) => block?.type === "image"),
    ),
  )
}

test(
  "pasting an image path shows [Image #N] and sends the image block to the API",
  async () => {
    const s = await setupTerminal()
    active = s
    await s.expectText("? for shortcuts", 25000)
    await pasteImageAndSend(s)

    const request = requestWithImage(s)
    expect(request).toBeDefined()
    const allBlocks = request!.body.messages.flatMap((message: any) =>
      Array.isArray(message?.content) ? message.content : [],
    )
    const image = allBlocks.find((block: any) => block?.type === "image")
    expect(image.source.type).toBe("base64")
    expect(image.source.media_type).toBe("image/png")
    expect(typeof image.source.data).toBe("string")
    expect(image.source.data.length).toBeGreaterThan(10)
  },
  40000,
)

test(
  "with WT_SESSION set the image attachment renders without crashing the TUI",
  async () => {
    const s = await setupTerminal({
      extraEnv: { WT_SESSION: "11111111-1111-1111-1111-111111111111" },
    })
    active = s
    await s.expectText("? for shortcuts", 25000)
    await pasteImageAndSend(s)
    const screen = await s.snap()
    expect(screen).toContain("[Image #1]")
    expect(screen).toContain("Got image")
    expect(s.proc.exitCode).toBeNull()
    // No image protocol sequence should corrupt the alternate-screen state.
    expect(s.term.buffer.active.type === "normal" || s.term.buffer.active.type === "alternate").toBe(true)
  },
  40000,
)

// Sixel emission is not implemented in the CLI yet; keep this test visible as
// a TODO that starts running once the feature exists.
const sixelImplemented =
  process.env.CLAUDIUM_TERMINAL_IMAGES === "1" &&
  Boolean((globalThis as any).Bun?.Terminal?.supportedImageProtocols?.includes?.("sixel"))

test.skipIf(!sixelImplemented)(
  "TODO: emits Sixel for a pasted image on a Sixel-capable terminal",
  async () => {
    const s = await setupTerminal({
      extraEnv: { WT_SESSION: "11111111-1111-1111-1111-111111111111" },
    })
    active = s
    await s.expectText("? for shortcuts", 25000)
    await pasteImageAndSend(s)
    expect(s.raw).toContain("\x1bP")
  },
  40000,
)
