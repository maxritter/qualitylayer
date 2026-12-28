import { expect, type Page, test } from "@playwright/test"
import { terminalScrollFixture } from "./terminal-scroll-fixture.ts"

type Diagnostics = {
  backend: string
  pendingWrites: number
  viewportY: number
  baseY: number
  scrollSensitivity?: number
  smoothScrollDuration?: number
  selectionLength: number
  mouseTrackingMode: string
}
type ScrollWindow = typeof window & {
  scrollTerminal: {
    mount(root: HTMLElement): Promise<void>
    diagnostics(): Diagnostics
    write(text: string): void
    dispose(): void
  }
}

let fixture: Awaited<ReturnType<typeof terminalScrollFixture>>
test.beforeAll(async () => {
  fixture = await terminalScrollFixture()
})
test.afterAll(async () => {
  await fixture?.stop()
})
test.afterEach(async ({ page }) => {
  await page.evaluate(() => (window as ScrollWindow).scrollTerminal?.dispose()).catch(() => {})
})

async function diagnostics(page: Page) {
  return page.evaluate(() => (window as ScrollWindow).scrollTerminal.diagnostics())
}

async function ready(
  page: Page,
  webgl: boolean,
  watching = true,
  base = fixture.base,
  history = true,
) {
  await page.goto(base)
  await page.evaluate(
    async ({ webgl, watching }) => {
      localStorage.setItem("qualitylayer-terminal-appearance", JSON.stringify({ webgl }))
      const path = "/terminal.js"
      const module = await import(path)
      const terminal = module.createXtermView({
        url: "/attach",
        generation: 1,
        watching,
        resume: "fixture",
      })
      ;(window as ScrollWindow).scrollTerminal = terminal
      await terminal.mount(document.getElementById("terminal"))
    },
    { webgl, watching },
  )
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const terminal = (window as ScrollWindow).scrollTerminal
        return (terminal.diagnostics() as Diagnostics & { connected: boolean }).connected
      }),
    )
    .toBe(true)
  if (!history) return
  await page.evaluate(() =>
    (window as ScrollWindow).scrollTerminal.write(
      Array.from(
        { length: 1800 },
        (_, index) =>
          `scroll row ${index.toString().padStart(4, "0")} · retain this reading position\r\n`,
      ).join(""),
    ),
  )
  await expect.poll(async () => (await diagnostics(page)).pendingWrites).toBe(0)
  expect((await diagnostics(page)).baseY).toBeGreaterThan(1000)
  if (webgl) expect((await diagnostics(page)).backend).toBe("webgl2")
  else expect((await diagnostics(page)).backend).toBe("dom")
}

async function wheel(page: Page, deltaY: number, count = 1, altKey = false) {
  await page.locator(".xterm-screen").hover()
  await page.evaluate(() => {
    const terminal = (window as ScrollWindow).scrollTerminal
    const root = document.getElementById("terminal")
    if (!root) throw new Error("Terminal fixture root is missing")
    const before = terminal.diagnostics().viewportY
    const start = performance.now()
    const frames: number[] = []
    const durations: number[] = []
    let running = true
    const frame = (at: number) => {
      frames.push(at)
      if (running) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    const onWheel = () => {
      const began = performance.now()
      requestAnimationFrame(() => durations.push(performance.now() - began))
    }
    root.addEventListener("wheel", onWheel, true)
    Object.assign(window, {
      scrollMeasure: {
        durations,
        finish: () => {
          running = false
          root.removeEventListener("wheel", onWheel, true)
          return {
            before,
            after: terminal.diagnostics().viewportY,
            elapsed: performance.now() - start,
            maxFrameGapMs: Math.max(
              0,
              ...frames.slice(1).map((time, index) => time - (frames[index] ?? time)),
            ),
          }
        },
      },
    })
  })
  if (altKey) await page.keyboard.down("Alt")
  for (let at = 0; at < count; at++) await page.mouse.wheel(0, deltaY)
  if (altKey) await page.keyboard.up("Alt")
  await page.waitForFunction(
    (count) =>
      (window as unknown as { scrollMeasure: { durations: number[] } }).scrollMeasure.durations
        .length >= count,
    count,
  )
  return page.evaluate(() =>
    (
      window as unknown as {
        scrollMeasure: {
          finish(): {
            before: number
            after: number
            elapsed: number
            maxFrameGapMs: number
          }
        }
      }
    ).scrollMeasure.finish(),
  )
}

for (const webgl of [false, true]) {
  test(`terminal scroll responds to wheel and trackpad deltas without delayed animation (${webgl ? "WebGL" : "DOM"})`, async ({
    page,
  }, info) => {
    await ready(page, webgl)
    const mouse = await wheel(page, -120)
    const trackpad = await wheel(page, -12, 20)
    const accelerated = await wheel(page, -120, 1, true)
    const root = await page.locator("#terminal").evaluate((node) => ({
      top: node.scrollTop,
      height: node.clientHeight,
      content: node.scrollHeight,
    }))
    await info.attach("terminal-scroll-measurements", {
      body: JSON.stringify(
        { backend: (await diagnostics(page)).backend, mouse, trackpad, alt: accelerated, root },
        null,
        2,
      ),
      contentType: "application/json",
    })
    console.log(
      JSON.stringify({
        backend: (await diagnostics(page)).backend,
        mouse,
        trackpad,
        alt: accelerated,
        root,
      }),
    )
    expect(mouse.before - mouse.after).toBeGreaterThanOrEqual(4)
    expect((await diagnostics(page)).smoothScrollDuration).toBe(0)
    expect(trackpad.before - trackpad.after).toBeGreaterThan(mouse.before - mouse.after)
    expect(accelerated.before - accelerated.after).toBeGreaterThan((mouse.before - mouse.after) * 3)
    expect(root.top).toBe(0)
    const reading = (await diagnostics(page)).viewportY
    await page.evaluate(() =>
      (window as ScrollWindow).scrollTerminal.write("new output while reading\r\n".repeat(50)),
    )
    await expect.poll(async () => (await diagnostics(page)).pendingWrites).toBe(0)
    expect((await diagnostics(page)).viewportY).toBe(reading)
    await page.getByRole("button", { name: "Jump to latest" }).click()
    await expect
      .poll(async () => {
        const d = await diagnostics(page)
        return d.viewportY === d.baseY
      })
      .toBe(true)
  })
}

test("controlling alternate-screen TUI mouse wheel is forwarded once and watching remains local", async ({
  page,
  request,
}) => {
  await ready(page, false, false)
  await page.evaluate(() =>
    (window as ScrollWindow).scrollTerminal.write("\x1b[?1049h\x1b[?1000h\x1b[?1006h"),
  )
  await expect.poll(async () => (await diagnostics(page)).pendingWrites).toBe(0)
  expect((await diagnostics(page)).mouseTrackingMode).toBe("vt200")
  await page.locator(".xterm-screen").hover()
  const before = (await diagnostics(page)).viewportY
  await page.mouse.wheel(0, -120)
  await expect
    .poll(async () => (await (await request.get(`${fixture.base}/input`)).json()).length)
    .toBeGreaterThan(0)
  const bytes: number[] = await (await request.get(`${fixture.base}/input`)).json()
  const mouseInput = new TextDecoder().decode(new Uint8Array(bytes))
  expect(mouseInput.startsWith("\x1b[<64;")).toBe(true)
  expect(mouseInput.slice(6)).toMatch(/^\d+;\d+M$/)
  expect((await diagnostics(page)).viewportY).toBe(before)
  await page.evaluate(() => (window as ScrollWindow).scrollTerminal.dispose())
  await ready(page, false, true)
  await page.evaluate(() => (window as ScrollWindow).scrollTerminal.write("\x1b[?1000h\x1b[?1006h"))
  await expect.poll(async () => (await diagnostics(page)).pendingWrites).toBe(0)
  expect((await diagnostics(page)).mouseTrackingMode).toBe("none")
  const watchingBefore = (await diagnostics(page)).viewportY
  await page.locator(".xterm-screen").hover()
  await page.mouse.wheel(0, -120)
  await expect.poll(async () => (await diagnostics(page)).viewportY).toBeLessThan(watchingBefore)
  expect(await (await request.get(`${fixture.base}/input`)).json()).toEqual(bytes)
})

test("a controlling agent's mouse mode cannot swallow normal-buffer scrollback", async ({
  page,
  request,
}) => {
  await ready(page, false, false)
  await page.evaluate(() => (window as ScrollWindow).scrollTerminal.write("\x1b[?1000h\x1b[?1006h"))
  await expect.poll(async () => (await diagnostics(page)).pendingWrites).toBe(0)
  expect((await diagnostics(page)).mouseTrackingMode).toBe("vt200")
  const prior = (await (await request.get(`${fixture.base}/input`)).json()) as number[]
  const before = (await diagnostics(page)).viewportY
  await page.locator(".xterm-screen").hover()
  await page.mouse.wheel(0, -120)
  await expect.poll(async () => (await diagnostics(page)).viewportY).toBeLessThan(before)
  const up = (await diagnostics(page)).viewportY
  await page.mouse.wheel(0, 60)
  await expect.poll(async () => (await diagnostics(page)).viewportY).toBeGreaterThan(up)
  expect(await (await request.get(`${fixture.base}/input`)).json()).toEqual(prior)
  await page.locator(".xterm-helper-textarea").focus()
  await page.keyboard.type("hello")
  await expect
    .poll(async () =>
      new TextDecoder().decode(
        new Uint8Array(
          (await (await request.get(`${fixture.base}/input`)).json()).slice(prior.length),
        ),
      ),
    )
    .toBe("hello")
})

test("reconnecting to a running older host preserves SGR wheel reports without restarting its agent", async ({
  page,
  request,
}) => {
  const older = await terminalScrollFixture({ legacySgrRebuild: true })
  try {
    await ready(page, false, false, older.base, false)
    await expect.poll(async () => (await diagnostics(page)).pendingWrites).toBe(0)
    expect((await diagnostics(page)).mouseTrackingMode).toBe("any")
    await page.locator(".xterm-screen").hover()
    await page.mouse.wheel(0, -120)
    await expect
      .poll(async () => (await (await request.get(`${older.base}/input`)).json()).length)
      .toBeGreaterThan(0)
    const text = new TextDecoder().decode(
      new Uint8Array(await (await request.get(`${older.base}/input`)).json()),
    )
    expect(text).toContain("\x1b[<64;")
    expect(text).not.toContain("\x1b[M")
  } finally {
    await older.stop()
  }
})

// Issue #242: every time a window was hidden and shown again, its WebGL context stayed alive until
// garbage collection. Past WebKit's limit of 16 live contexts the oldest one is taken, which was the
// terminal on screen: it went blank, then fell back to drawing without WebGL. Chromium collects
// them sooner; the App's WebKit (`--project desktop-webkit`) shows the difference.
test("hiding and showing a terminal never takes the WebGL context of the one on screen", async ({
  page,
}) => {
  await ready(page, true, true, fixture.base, false)
  await page.evaluate(async () => {
    const other = document.createElement("div")
    other.id = "toggled"
    other.style.cssText = "position:relative;width:400px;height:300px"
    document.body.append(other)
    const path = "/terminal.js"
    const module = await import(path)
    const toggled = module.createXtermView({
      url: "/attach",
      generation: 1,
      watching: true,
      resume: "fixture",
    })
    Reflect.set(window, "toggledTerminal", toggled)
    await toggled.mount(other)
  })
  // Conversation, Terminal, Files: each switch, a click of its own, hides and shows the window again.
  // A person clicks no faster than the browser handles the context a hidden window handed back.
  for (let at = 0; at < 20; at++)
    await page.evaluate(async () => {
      const toggled = Reflect.get(window, "toggledTerminal")
      const drawing = [...document.querySelectorAll<HTMLCanvasElement>("#toggled canvas")].find(
        (canvas) => canvas.getContext("webgl2") !== null,
      )
      const handedBack = new Promise((done) =>
        drawing?.addEventListener("webglcontextlost", () => done("event"), { once: true }),
      )
      const frames = new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done("frames"))),
      )
      toggled.setVisible(false)
      await Promise.race([handedBack, frames])
      toggled.setVisible(true)
    })
  const onScreen = await page.evaluate(() => {
    const gl = [...document.querySelectorAll<HTMLCanvasElement>("#terminal .xterm-screen canvas")]
      .map((canvas) => canvas.getContext("webgl2"))
      .find((context) => context !== null)
    return {
      lost: gl?.isContextLost(),
      backend: (window as ScrollWindow).scrollTerminal.diagnostics().backend,
    }
  })
  await page.evaluate(() => Reflect.get(window, "toggledTerminal").dispose())
  expect(onScreen).toEqual({ lost: false, backend: "webgl2" })
})

/**
 * Counts the frames the browser paints while `action` runs, and those whose WebGL canvas is empty
 * (the pane shows its bare background, a flash). A ResizeObserver delivers after every
 * animation-frame callback, xterm's drawing included, and right before the paint; a probe element
 * that changes width each frame makes it deliver once per frame.
 */
async function paintedFrames(page: Page, action: () => Promise<void>) {
  await page.evaluate(() => {
    const sample = Object.assign(document.createElement("canvas"), { width: 32, height: 32 })
    const context = sample.getContext("2d", { willReadFrequently: true })
    const probe = document.createElement("div")
    probe.style.cssText = "position:fixed;left:0;top:0;height:1px;opacity:0;pointer-events:none"
    document.body.append(probe)
    const counts = { frames: 0, empty: 0, running: true }
    new ResizeObserver(() => {
      const gl = [...document.querySelectorAll<HTMLCanvasElement>("#terminal canvas")].find(
        (canvas) => canvas.width > 0 && canvas.getContext("webgl2") !== null,
      )
      if (!counts.running || !gl || !context) return
      context.clearRect(0, 0, 32, 32)
      context.drawImage(gl, 0, 0, 32, 32)
      const pixels = context.getImageData(0, 0, 32, 32).data
      counts.frames++
      if (pixels.every((value, at) => at % 4 !== 3 || value === 0)) counts.empty++
    }).observe(probe)
    let wide = false
    const frame = () => {
      wide = !wide
      probe.style.width = wide ? "2px" : "1px"
      if (counts.running) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    Reflect.set(window, "paintedCounts", counts)
  })
  await action()
  return page.evaluate(() => {
    const counts = Reflect.get(window, "paintedCounts")
    counts.running = false
    return { frames: counts.frames as number, empty: counts.empty as number }
  })
}

// Issue #242 and the flicker in Claude Code sessions: each time the pane's height changed (the
// waiting strip under the terminal comes and goes at every turn), the resize cleared the WebGL
// canvas inside an animation frame, and the agent's synchronized repaint then held xterm's drawing
// while the canvas stayed empty. The pane flashed its bare background for one to six frames.
test("a pane height change never paints the terminal empty", async ({ page, request }) => {
  const repainting = await terminalScrollFixture({ repaintOnResize: true })
  try {
    await ready(page, true, false, repainting.base, true)
    const counts = await paintedFrames(page, async () => {
      for (const height of [560, 600, 560, 600, 560, 600]) {
        await page.locator("#terminal").evaluate((node, px) => {
          ;(node as HTMLElement).style.height = `${px}px`
        }, height)
        await page.waitForTimeout(250)
      }
    })
    const resizes: number[][] = await (await request.get(`${repainting.base}/resizes`)).json()
    expect(resizes.length).toBeGreaterThanOrEqual(6)
    // One frame per height at least was seen; how many a busy machine draws says nothing.
    expect(counts.frames).toBeGreaterThanOrEqual(6)
    expect(counts.empty).toBe(0)
  } finally {
    await page.evaluate(() => (window as ScrollWindow).scrollTerminal?.dispose()).catch(() => {})
    await repainting.stop()
  }
})

// Switching the pane to Conversation or Files and back hid and showed the terminal: it dropped what
// arrived meanwhile, reconnected for a fresh replay behind a loading screen, lost the reading
// position and started a new, empty WebGL canvas.
test("a terminal shown again draws what arrived while hidden at once, where the person was reading", async ({
  page,
}) => {
  await ready(page, true)
  await wheel(page, -240)
  const reading = await diagnostics(page)
  expect(reading.viewportY).toBeLessThan(reading.baseY)
  const counts = await paintedFrames(page, async () => {
    await page.evaluate(() => {
      const terminal = (window as ScrollWindow).scrollTerminal as ScrollWindow["scrollTerminal"] & {
        setVisible(visible: boolean): void
      }
      terminal.setVisible(false)
      terminal.write("arrived while hidden\r\n".repeat(40))
      terminal.setVisible(true)
    })
    await expect.poll(async () => (await diagnostics(page)).pendingWrites).toBe(0)
    await page.waitForTimeout(200)
  })
  const shown = await diagnostics(page)
  expect(shown.baseY).toBe(reading.baseY + 40)
  expect(shown.viewportY).toBe(reading.viewportY)
  expect(shown.backend).toBe("webgl2")
  expect(counts.empty).toBe(0)
})

/** The pane's inner height, the screen's height and the room left under it, in CSS pixels. */
async function screenFit(page: Page) {
  return page.evaluate(() => {
    const root = document.getElementById("terminal") as HTMLElement
    const style = getComputedStyle(root)
    const inner = root.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
    const screen = root.querySelector(".xterm-screen")?.getBoundingClientRect().height ?? 0
    const rows = root.querySelectorAll(".xterm-accessibility-tree > div").length
    return { inner, screen, room: inner - screen, cell: rows ? screen / rows : 0 }
  })
}

// Issue #242: the pane fitted itself with the cells it had drawn, the fallback font's, while the
// bundled font was already loaded. The resize itself measured the font's taller cells, and nothing
// fitted again: Codex's trust screen ran past the pane's bottom (39 rows in a pane of 33), the
// overflow that put a scrollbar in the pane.
test("a terminal fits its pane again when the font's cells change size", async ({ page }) => {
  const held = await terminalScrollFixture({ holdFonts: true })
  try {
    await ready(page, true, false, held.base, false)
    await expect.poll(async () => (await screenFit(page)).room).toBeGreaterThanOrEqual(0)
    const fallback = (await screenFit(page)).cell
    await page.request.get(`${held.base}/release-fonts`)
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.fonts].some(
            (font) =>
              font.family.includes("QualityLayer Terminal Mono") && font.status === "loaded",
          ),
        ),
      )
      .toBe(true)
    // The startup card takes room above the terminal: a fit, then a resize, with the new font.
    await page.locator("#terminal").evaluate((node) => {
      ;(node as HTMLElement).style.height = "520px"
    })
    // Filled to within one row of the font's cells, never past the bottom.
    await expect
      .poll(async () => {
        const fit = await screenFit(page)
        return fit.cell !== fallback && fit.room >= 0 && fit.room < fit.cell
      })
      .toBe(true)
  } finally {
    await page.evaluate(() => (window as ScrollWindow).scrollTerminal?.dispose()).catch(() => {})
    await held.stop()
  }
})

// Issue #242, the trust screen that flashed without end: with classic scrollbars (a Mac with a mouse,
// or "Show scroll bars: Always") anything past the pane's edge, here xterm's input field left below
// it by a resize, put a scrollbar in the pane. The fit measured the narrower pane and resized the
// agent; its repaint left no overflow, the scrollbar went, the fit widened it again, and so on.
test("a pane the terminal fits never scrolls, so a scrollbar cannot resize it", async ({
  page,
  request,
}) => {
  const repainting = await terminalScrollFixture({ repaintOnResize: true })
  try {
    await ready(page, true, false, repainting.base, false)
    await page.addStyleTag({
      content:
        "#terminal{padding:8px 12px}#terminal::-webkit-scrollbar{width:15px;height:15px;background:#444}#terminal::-webkit-scrollbar-thumb{background:#888}",
    })
    const settled = async () =>
      (await (await request.get(`${repainting.base}/resizes`)).json()).length
    let count = -1
    await expect
      .poll(
        async () => {
          const now = await settled()
          const same = now === count
          count = now
          return same
        },
        { intervals: [300] },
      )
      .toBe(true)
    const width = await page.locator("#terminal").evaluate((node) => node.clientWidth)
    await page.locator("#terminal .xterm-helper-textarea").evaluate((node) => {
      ;(node as HTMLElement).style.top =
        `${(node.closest("#terminal") as HTMLElement).clientHeight + 20}px`
    })
    // Over the padding, outside xterm's own screen: nothing there may scroll the pane either.
    await page.mouse.move(4, 300)
    await page.mouse.wheel(0, 120)
    await page.waitForTimeout(500)
    expect(
      await page.locator("#terminal").evaluate((node) => ({
        width: node.clientWidth,
        top: node.scrollTop,
      })),
    ).toEqual({ width, top: 0 })
    expect(await settled()).toBe(count)
  } finally {
    await page.evaluate(() => (window as ScrollWindow).scrollTerminal?.dispose()).catch(() => {})
    await repainting.stop()
  }
})
