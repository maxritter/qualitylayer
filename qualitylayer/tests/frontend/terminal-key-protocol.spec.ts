import { expect, type Page, test } from "@playwright/test"
import { terminalScrollFixture } from "./terminal-scroll-fixture.ts"

let fixture: Awaited<ReturnType<typeof terminalScrollFixture>>

test.beforeAll(async () => {
  fixture = await terminalScrollFixture()
})
test.afterAll(async () => {
  await fixture?.stop()
})

async function mount(page: Page) {
  await page.goto(fixture.base)
  await page.evaluate(async () => {
    localStorage.setItem("qualitylayer-terminal-appearance", JSON.stringify({ webgl: false }))
    const path = "/terminal.js"
    const module = await import(path)
    const terminal = module.createXtermView({
      url: "/attach",
      generation: 1,
      watching: false,
      resume: "isolated keyboard protocol fixture",
    })
    Object.assign(window, { keyTerminal: terminal })
    await terminal.mount(document.getElementById("terminal"))
  })
  await page.waitForFunction(() => {
    const terminal = (
      window as unknown as {
        keyTerminal: { diagnostics(): { connected: boolean; pendingWrites: number } }
      }
    ).keyTerminal
    const state = terminal.diagnostics()
    return state.connected && state.pendingWrites === 0
  })
}

async function output(page: Page, parts: string[]) {
  for (const part of parts) {
    await page.evaluate((text) => {
      const terminal = (window as unknown as { keyTerminal: { write(text: string): void } })
        .keyTerminal
      terminal.write(text)
    }, part)
    await page.waitForFunction(
      () =>
        (
          window as unknown as {
            keyTerminal: { diagnostics(): { pendingWrites: number } }
          }
        ).keyTerminal.diagnostics().pendingWrites === 0,
    )
  }
}

async function ctrlEnter(page: Page) {
  const before = ((await (await fetch(`${fixture.base}/input`)).json()) as number[]).length
  await page.evaluate(() =>
    (window as unknown as { keyTerminal: { focus(): void } }).keyTerminal.focus(),
  )
  await page.keyboard.press("Control+Enter")
  await expect
    .poll(async () => ((await (await fetch(`${fixture.base}/input`)).json()) as number[]).length)
    .toBeGreaterThan(before)
  const bytes = ((await (await fetch(`${fixture.base}/input`)).json()) as number[]).slice(before)
  return new TextDecoder().decode(Uint8Array.from(bytes))
}

const protocol = { enable: "\x1b[>5u", disable: "\x1b[<u", key: "\x1b[13;5u" }

test("Ctrl+Enter survives every output chunk boundary", async ({ page }) => {
  try {
    await mount(page)
    for (let split = 1; split < protocol.enable.length; split++) {
      await output(page, [protocol.enable.slice(0, split), protocol.enable.slice(split)])
      expect(await ctrlEnter(page), `enable split ${split}`).toBe(protocol.key)
      await output(page, [protocol.disable])
      expect(await ctrlEnter(page)).toBe("\r")
    }
    await output(page, [protocol.enable])
    for (let split = 1; split < protocol.disable.length; split++) {
      await output(page, [protocol.disable.slice(0, split), protocol.disable.slice(split)])
      expect(await ctrlEnter(page), `disable split ${split}`).toBe("\r")
      await output(page, [protocol.enable])
    }
  } finally {
    await page
      .evaluate(() =>
        (window as unknown as { keyTerminal?: { dispose(): void } }).keyTerminal?.dispose(),
      )
      .catch(() => {})
  }
})
