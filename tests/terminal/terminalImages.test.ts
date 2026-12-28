// Terminal-image protocol E2E: paste an image and assert the CLI emits the
// exact graphics escape for the detected terminal (Sixel, Kitty, iTerm2),
// wraps it for tmux passthrough when forced, and falls back to the
// [Image #N] chip on a plain xterm-256color terminal.
import { afterEach, expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { encodeTerminalImage } from "../../src/utils/terminalImage"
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

const imageLayout = { maxCols: 40, maxRows: 10 } as const

// The image is 1x1 in a 100-column terminal, so the Image component fits it
// into a single cell with the default 10x20 cell size.
async function expectedSequence(
  protocol: "sixel" | "kitty" | "iterm2",
  multiplexer?: "tmux" | "screen",
) {
  const encoded = await encodeTerminalImage(pixelPng, protocol, {
    ...imageLayout,
    ...(multiplexer ? { multiplexer } : {}),
  })
  expect(encoded.cols).toBe(1)
  expect(encoded.rows).toBe(1)
  return encoded.sequence
}

// Graphics escape markers, one per protocol. Used to assert exclusivity.
const MARKERS = {
  sixel: "\x1bP0;1;0q",
  kitty: "\x1b_Ga=T",
  iterm: "\x1b]1337;File=inline=1",
  tmux: "\x1bPtmux;",
} as const

// Paste an absolute image path and submit it, returning the raw-byte offset
// captured just before Enter so the window only covers post-send rendering.
async function pasteAndSend(s: TerminalSession) {
  const imagePath = join(s.proj, "pixel.png")
  writeFileSync(imagePath, pixelPng)
  await s.write(keys.paste(imagePath), 200)
  await s.expectText("[Image #1]", 10000)
  const offset = s.rawByteOffset()
  await s.write(keys.enter, 100)
  await s.expectText("Got image", 20000)
  return offset
}

function markersIn(raw: string): Record<keyof typeof MARKERS, boolean> {
  return {
    sixel: raw.includes(MARKERS.sixel),
    kitty: raw.includes(MARKERS.kitty),
    iterm: raw.includes(MARKERS.iterm),
    tmux: raw.includes(MARKERS.tmux),
  }
}

function attachmentRow(screen: string): string | undefined {
  return screen.split("\n").find(line => line.includes("⎿"))
}

test(
  "pasting an image path shows [Image #N] and sends the image block to the API",
  async () => {
    const s = await setupTerminal()
    active = s
    await s.expectText("? for shortcuts", 25000)
    await pasteAndSend(s)

    const request = s.requests.find(request =>
      Array.isArray(request.body?.messages) &&
      request.body.messages.some((message: any) =>
        Array.isArray(message?.content) &&
        message.content.some((block: any) => block?.type === "image"),
      ),
    )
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
  "WT_SESSION emits the exact Sixel sequence for the pasted image",
  async () => {
    const s = await setupTerminal({
      extraEnv: { WT_SESSION: "11111111-1111-1111-1111-111111111111" },
    })
    active = s
    await s.expectText("? for shortcuts", 25000)
    const offset = await pasteAndSend(s)

    const expected = await expectedSequence("sixel")
    expect(expected.startsWith("\x1bP0;1;0q")).toBe(true)
    expect(expected.endsWith("\x1b\\")).toBe(true)

    const raw = await s.waitForRaw(expected, 15000, offset)
    expect(raw).toContain(`\x1b7${expected}\x1b8\x1b[C`)
    expect(markersIn(raw).sixel).toBe(true)
    expect(markersIn(raw).kitty).toBe(false)
    expect(markersIn(raw).iterm).toBe(false)
    expect(markersIn(raw).tmux).toBe(false)
    expect(raw).not.toContain("\uE000")
    expect(raw).not.toContain("\uE002")

    // The reserved image cell replaced the chip: the attachment row keeps the
    // single ⎿ gutter but no literal [Image #1] chip text.
    const screen = await s.snap()
    expect(screen).not.toContain("\uE000")
    expect(screen).not.toContain("\uE002")
    const row = attachmentRow(screen)
    expect(row).toBeDefined()
    expect(row).toContain("⎿")
    expect(row).not.toContain("[Image #1]")
    expect(screen).toContain("Got image")
    expect(s.proc.exitCode).toBeNull()
  },
  45000,
)

test(
  "KITTY_WINDOW_ID emits the exact Kitty graphics sequence",
  async () => {
    const s = await setupTerminal({
      extraEnv: { KITTY_WINDOW_ID: "1" },
    })
    active = s
    await s.expectText("? for shortcuts", 25000)
    const offset = await pasteAndSend(s)

    const expected = await expectedSequence("kitty")
    expect(expected.startsWith("\x1b_Ga=T,f=100,t=d,c=1,r=1,q=2,m=0;")).toBe(true)
    expect(expected.endsWith("\x1b\\")).toBe(true)

    const raw = await s.waitForRaw(expected, 15000, offset)
    expect(raw).toContain(`\x1b7${expected}\x1b8\x1b[C`)
    expect(markersIn(raw).kitty).toBe(true)
    expect(markersIn(raw).sixel).toBe(false)
    expect(markersIn(raw).iterm).toBe(false)
    expect(markersIn(raw).tmux).toBe(false)
    expect(raw).not.toContain("\uE000")
    expect(raw).not.toContain("\uE002")

    const screen = await s.snap()
    expect(screen).toContain("Got image")
    const row = attachmentRow(screen)
    expect(row).toBeDefined()
    expect(row).toContain("⎿")
    expect(row).not.toContain("[Image #1]")
    expect(s.proc.exitCode).toBeNull()
  },
  45000,
)

test(
  "TERM=xterm-kitty also selects the Kitty graphics protocol",
  async () => {
    const s = await setupTerminal({
      extraEnv: { TERM: "xterm-kitty" },
    })
    active = s
    await s.expectText("? for shortcuts", 25000)
    const offset = await pasteAndSend(s)

    const expected = await expectedSequence("kitty")
    const raw = await s.waitForRaw(expected, 15000, offset)
    expect(raw).toContain("\x1b_Ga=T")
    expect(markersIn(raw).sixel).toBe(false)
    expect(markersIn(raw).iterm).toBe(false)
  },
  45000,
)

test(
  "TERM_PROGRAM=iTerm.app emits the OSC 1337 inline image sequence",
  async () => {
    const s = await setupTerminal({
      extraEnv: { TERM_PROGRAM: "iTerm.app" },
    })
    active = s
    await s.expectText("? for shortcuts", 25000)
    const offset = await pasteAndSend(s)

    const expected = await expectedSequence("iterm2")
    expect(
      expected.startsWith(
        "\x1b]1337;File=inline=1;width=1;height=1;preserveAspectRatio=1:",
      ),
    ).toBe(true)
    expect(expected.endsWith("\x1b\\")).toBe(true)

    const raw = await s.waitForRaw(expected, 15000, offset)
    expect(raw).toContain(`\x1b7${expected}\x1b8\x1b[C`)
    expect(markersIn(raw).iterm).toBe(true)
    expect(markersIn(raw).sixel).toBe(false)
    expect(markersIn(raw).kitty).toBe(false)
    expect(markersIn(raw).tmux).toBe(false)
    expect(raw).not.toContain("\uE000")
    expect(raw).not.toContain("\uE002")

    const screen = await s.snap()
    expect(screen).toContain("Got image")
    const row = attachmentRow(screen)
    expect(row).toBeDefined()
    expect(row).toContain("⎿")
    expect(row).not.toContain("[Image #1]")
    expect(s.proc.exitCode).toBeNull()
  },
  45000,
)

test(
  "plain xterm-256color emits no graphics escapes and keeps the [Image #1] chip",
  async () => {
    const s = await setupTerminal()
    active = s
    await s.expectText("? for shortcuts", 25000)
    const offset = await pasteAndSend(s)

    await s.expectText("[Image #1]", 10000)
    const raw = s.rawBytesSince(offset).toString("latin1")
    for (const marker of Object.values(MARKERS)) {
      expect(raw).not.toContain(marker)
    }
    const allRaw = s.rawBytes().toString("latin1")
    expect(allRaw).not.toContain("\x1bP0;1;0q")
    expect(allRaw).not.toContain("\x1b_Ga=T")
    expect(allRaw).not.toContain("\x1b]1337;File=")

    const screen = await s.snap()
    // The attachment row renders the literal chip next to the ⎿ gutter.
    const row = attachmentRow(screen)
    expect(row).toBeDefined()
    expect(row).toContain("⎿")
    expect(row).toContain("[Image #1]")
  },
  40000,
)

test(
  "forced sixel inside tmux is wrapped in DCS passthrough with doubled escapes",
  async () => {
    const s = await setupTerminal({
      extraEnv: {
        TMUX: "/tmp/tmux-1000/default,123,0",
        CLAUDIUM_TERMINAL_IMAGES: "sixel",
      },
    })
    active = s
    await s.expectText("? for shortcuts", 25000)
    const offset = await pasteAndSend(s)

    const inner = await expectedSequence("sixel")
    const expected = await expectedSequence("sixel", "tmux")
    expect(expected.startsWith("\x1bPtmux;\x1b\x1bP0;1;0q")).toBe(true)
    expect(expected.endsWith("\x1b\x1b\\\x1b\\")).toBe(true)
    expect(expected).toContain(inner.replaceAll("\x1b", "\x1b\x1b"))

    const raw = await s.waitForRaw(expected, 15000, offset)
    expect(raw).toContain(`\x1b7${expected}\x1b8\x1b[C`)
    expect(raw).toContain("\x1bPtmux;")
    expect(raw).toContain("\x1b\x1bP0;1;0q")
    // No bare (unwrapped) Sixel sequence should leak past tmux.
    expect(raw).not.toContain(`\x1b7${inner}\x1b8`)
    expect(markersIn(raw).kitty).toBe(false)
    expect(markersIn(raw).iterm).toBe(false)
    expect(raw).not.toContain("\uE000")
    expect(raw).not.toContain("\uE002")

    const screen = await s.snap()
    expect(screen).toContain("Got image")
    const row = attachmentRow(screen)
    expect(row).toBeDefined()
    expect(row).toContain("⎿")
    expect(row).not.toContain("[Image #1]")
    expect(s.proc.exitCode).toBeNull()
  },
  45000,
)
