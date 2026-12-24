import { expect, test } from "bun:test"
import type { TerminalView } from "../../src/ui/agent-window/view.ts"
import { terminalScrollFixture } from "../frontend/terminal-scroll-fixture.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"

type TestWindow = Window & {
  presentation: string[]
  terminal: TerminalView
  mount: Promise<void>
}

test("a cold terminal connects and draws while all bundled font downloads are held", async () => {
  const fixture = await terminalScrollFixture({ holdFonts: true })
  const executablePath = findChrome()
  if (!executablePath) throw new Error("Chrome is required for terminal loading verification")
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage()
    await page.goto(fixture.base)
    await page.evaluate(async () => {
      const target = window as unknown as TestWindow
      const { createXtermView } = await import(`${location.origin}/terminal.js`)
      target.presentation = []
      target.terminal = createXtermView({
        url: "/attach",
        generation: 1,
        watching: false,
        resume: "synthetic",
        onPresentation: (state: string) => target.presentation.push(state),
      })
      target.mount = target.terminal.mount(document.getElementById("terminal") as HTMLElement)
    })
    await page.waitForFunction(
      () => (window as unknown as { presentation: string[] }).presentation.includes("ready"),
      undefined,
      { timeout: 45_000 },
    )
    await page.evaluate(async () => {
      const target = window as unknown as TestWindow
      await target.mount
      target.terminal.write("Rendered before fonts were released\r\n")
    })
    await page.waitForFunction(
      () =>
        (
          window as unknown as { terminal: { diagnostics(): { pendingWrites: number } } }
        ).terminal.diagnostics().pendingWrites === 0,
    )
    expect(await page.locator(".xterm-screen").boundingBox()).not.toBeNull()
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { terminal: { diagnostics(): { connected: boolean } } }
          ).terminal.diagnostics().connected,
      ),
    ).toBe(true)
    expect(
      await page.evaluate(() => (window as unknown as { presentation: string[] }).presentation),
    ).toEqual(["connecting", "ready"])
    await page.evaluate(() =>
      (window as unknown as { terminal: { dispose(): void } }).terminal.dispose(),
    )
  } finally {
    await fetch(`${fixture.base}/release-fonts`)
    await browser.close()
    await fixture.stop()
  }
})
