import { expect, test } from "bun:test"
import type { Page } from "@playwright/test"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()

async function enterVerify(page: Page) {
  const outline = page.getByRole("button", { name: "On this page", exact: true })
  await webExpect
    .poll(async () => {
      for (const selector of [
        '[data-testid="tour"] button.skip',
        '[data-testid="blocked"] .foot button',
      ]) {
        const gate = page.locator(selector)
        if (await gate.isVisible()) await gate.click()
      }
      return outline.isVisible()
    })
    .toBe(true)
}

test.skipIf(!chrome)("Verify outline lands on the evidence heading in both widths", async () => {
  const repo = await tmpRepo()
  let cockpit: Awaited<ReturnType<typeof startCockpit>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    const task = await walkTaskTo(repo, "Verify outline focus", "final")
    cockpit = await startCockpit(repo)
    const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]
    const id = tasks.find(({ slug }) => slug === task.slug)?.id
    expect(id).toBeTruthy()
    const route = `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id as string)}/verify`
    browser = await chromium.launch({ executablePath: chrome as string, headless: true })

    for (const width of [390, 1440]) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        reducedMotion: "reduce",
      })
      try {
        await page.goto(await pairedUrl(route))
        await enterVerify(page)
        const evidence = page.getByRole("region", { name: "How it was proven", exact: true })
        const heading = evidence.getByRole("heading", { level: 2, name: "How it was proven" })
        await webExpect(heading).toBeVisible()
        await webExpect(evidence.getByRole("button").first()).toBeVisible()
        const outline = page.getByRole("button", { name: "On this page", exact: true })
        const list = page.getByTestId("outline-scroll")
        for (const activation of ["keyboard", "pointer"]) {
          if (activation === "keyboard") {
            await outline.focus()
            await page.keyboard.press("Enter")
          } else await outline.click()
          const item = list.getByRole("button", { name: "How it was proven", exact: true })
          if (activation === "keyboard") {
            for (let tab = 0; tab < (await list.getByRole("button").count()); tab++) {
              if (await item.evaluate((element) => element === document.activeElement)) break
              await page.keyboard.press("Tab")
            }
            await webExpect(item).toBeFocused()
            await page.keyboard.press("Enter")
          } else await item.click()
          await webExpect(list).toBeHidden()
          await webExpect(heading).toBeFocused()
          await webExpect(heading).toBeInViewport()
          await page.keyboard.press("Tab")
          await webExpect
            .poll(() =>
              heading.evaluate((element) => {
                const focused = document.activeElement
                return (
                  focused !== null &&
                  focused !== document.body &&
                  Boolean(
                    element.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING,
                  )
                )
              }),
            )
            .toBe(true)
        }
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser?.close()
    await cockpit?.kill()
    repo.cleanup()
  }
})
