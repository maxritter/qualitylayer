import { beforeAll, expect, test } from "bun:test"
import { resolveRepo } from "../../src/core/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect as browserExpect } from "../helpers/webExpect.ts"

beforeAll(ensureBuilt)
test("Board persists explicit Standard separately from following the project default", async () => {
  const fixture = await tmpRepo()
  try {
    const project = await resolveRepo(realCtx({ env: fixture.env, cwd: fixture.repo }))
    if (!project.ok) throw Error(project.error.message)
    expect((await fixture.run(["board", "pause", "--json"])).code).toBe(0)
    const server = await startCockpit(fixture)
    try {
      const browser = await chromium.launch({
        executablePath: findChrome() ?? undefined,
        headless: true,
      })
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
        page.setDefaultTimeout(45_000)
        await page.goto(
          await pairedUrl(
            `${server.base}/?token=${server.token}&in=app#/board/${encodeURIComponent(project.data.id)}`,
          ),
        )
        const skip = page.getByRole("button", { name: "Skip tour", exact: true })
        if (await skip.isVisible()) await skip.click()
        const newIdea = page.getByRole("button", { name: "New idea", exact: true })
        await newIdea.click()
        const selector = page.getByTestId("card-factory-select")
        await browserExpect(selector).toBeEnabled()
        await browserExpect(selector).toHaveValue("")
        await selector.selectOption("ql/standard")
        const outcome = "Verify factory selection"
        await page.getByLabel("Outcome", { exact: true }).fill(outcome)
        await page.getByRole("button", { name: "Save idea", exact: true }).click()
        await page.getByText(outcome, { exact: true }).first().waitFor()
        await page.reload()
        await page.getByText(outcome, { exact: true }).first().click()
        await browserExpect(selector).toHaveValue("ql/standard")
      } finally {
        await browser.close()
      }
    } finally {
      await server.stop()
    }
  } finally {
    fixture.cleanup()
  }
})
