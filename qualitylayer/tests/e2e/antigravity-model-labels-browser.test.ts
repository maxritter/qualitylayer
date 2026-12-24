import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { Config } from "../../src/core/config-values.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "Antigravity shows separate model and effort choices and saves the native ID across reloads",
  async () => {
    const repo = await tmpRepo()
    let cockpit: Awaited<ReturnType<typeof startCockpit>> | undefined
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      const carbon = "gemini-4-carbon-high"
      const neon = "gemini-4-neon-medium"
      const neonHigh = "gemini-4-neon-high"
      repo.env.QUALITYLAYER_ANTIGRAVITY_BIN = fakeExecutable(
        repo.root,
        "agy",
        `
        if (process.argv.includes("models")) console.log("${carbon}\\tGemini 4 Carbon (High)\\n${neon}\\tGemini 4 Neon (Medium)\\n${neonHigh}\\tGemini 4 Neon (High)")
        else if (process.argv.includes("--version")) console.log("1.5.13")
      `,
      )
      cockpit = await startCockpit(repo)
      const app = cockpit
      const config = async () => (await app.json("/api/config")).config as Config
      await cockpit.json("/api/config", {
        method: "PUT",
        body: JSON.stringify({
          planning: { defaults: { antigravity: { model: carbon } } },
          implement: { defaults: { antigravity: { orchestrator: carbon, builder: neonHigh } } },
          models: { antigravity: { judge: carbon, design: carbon, helpers: neon } },
        }),
      })
      browser = await chromium.launch({ executablePath: chrome ?? undefined, headless: true })
      const page = await browser.newPage({ viewport: { width: 1280, height: 960 } })
      await page.addLocatorHandler(page.locator('[data-testid="tour"] button.skip'), (button) =>
        button.click(),
      )
      const welcome = page
        .getByTestId("blocked")
        .filter({ has: page.getByRole("heading", { name: "QualityLayer in this browser" }) })
      await page.addLocatorHandler(welcome.locator(".foot button").first(), (button) =>
        button.click(),
      )
      await page.goto(
        await pairedUrl(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/settings/models/antigravity`,
        ),
      )
      const group = page.getByRole("radiogroup", { name: "Agent whose role defaults you set" })
      await webExpect(group.getByRole("radio").nth(1)).toHaveAccessibleName("Antigravity")
      const plan = page.getByRole("combobox", {
        name: "ql/planner model in Antigravity",
        exact: true,
      })
      await webExpect(plan).toHaveText("Gemini 4 Carbon", { timeout: 45_000 })
      const effort = page.getByRole("combobox", {
        name: "ql/planner model in Antigravity: effort",
        exact: true,
      })
      await webExpect(effort).toHaveText("High")
      await webExpect(plan).toHaveAttribute("title", carbon)
      // The Fast role reads the build worker slot: its native ID carries the effort.
      await webExpect(
        page.getByRole("combobox", { name: "ql/fast model in Antigravity", exact: true }),
      ).toHaveText("Gemini 4 Neon")
      await webExpect(
        page.getByRole("combobox", { name: "ql/fast model in Antigravity: effort", exact: true }),
      ).toHaveText("High")
      await webExpect(plan.locator("svg.lucide-sparkles")).toHaveCount(1)
      const proof = process.env.QUALITYLAYER_MODEL_LABELS_PROOF
      if (proof) {
        await mkdir(proof, { recursive: true })
        for (const theme of ["light", "dark"]) {
          await app.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
          for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 960 })
            await page.reload()
            await webExpect
              .poll(() => page.locator("html").evaluate((el) => el.classList.contains("dark")))
              .toBe(theme === "dark")
            await webExpect(plan).toHaveText("Gemini 4 Carbon")
            await webExpect
              .poll(() =>
                plan.evaluate((el) => {
                  const r = el.getBoundingClientRect()
                  return (
                    r.width > 100 &&
                    r.left >= 0 &&
                    r.right <= innerWidth &&
                    document.documentElement.scrollWidth <= innerWidth
                  )
                }),
              )
              .toBe(true)
            await page.screenshot({ path: join(proof, `model-roles-${width}-${theme}.png`) })
          }
        }
      }
      await plan.click()
      await page.getByRole("option", { name: "Gemini 4 Neon", exact: true }).click()
      await webExpect(effort).toHaveText("High")
      await webExpect
        .poll(async () => (await config()).planning.defaults.antigravity.model)
        .toBe(neonHigh)
      await effort.click()
      await page.getByRole("option", { name: "Medium", exact: true }).click()
      await webExpect
        .poll(async () => (await config()).planning.defaults.antigravity.model)
        .toBe(neon)
      await page.reload()
      await webExpect(plan).toHaveText("Gemini 4 Neon")
      await webExpect(effort).toHaveText("Medium")
      await webExpect(plan).toHaveAttribute("title", neon)
      expect((await config()).models.antigravity.judge).toBe(carbon)
    } finally {
      await browser?.close()
      await cockpit?.stop()
      repo.cleanup()
    }
  },
)
