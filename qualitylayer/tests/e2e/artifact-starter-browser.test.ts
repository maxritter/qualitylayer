import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let fixture: TmpRepo
let file = ""
const path = `modules/${"connected-artifact-page-".repeat(20)}.tsx`

beforeAll(async () => {
  fixture = await tmpRepo()
  const made = await fixture.run(["artifact", "new", "starter", "--purpose", `Review ${path}`])
  expect(made.code).toBe(0)
  file = join(fixture.repo, String(made.json.file))
}, 60_000)
afterAll(() => fixture?.cleanup())

for (const width of [1440, 390])
  for (const theme of ["light", "dark"] as const)
    test(`untouched artifact starter at ${width}px honors forced ${theme} against the system theme`, async () => {
      const chrome = findChrome()
      if (!chrome) throw new Error("Starter qualification requires the managed browser")
      const browser = await chromium.launch({ executablePath: chrome, headless: true })
      try {
        const context = await browser.newContext({
          viewport: { width, height: 844 },
          colorScheme: theme === "dark" ? "light" : "dark",
        })
        const page = await context.newPage()
        const errors: string[] = []
        page.on("pageerror", (error) => errors.push(error.message))
        await page.goto(pathToFileURL(file).href)
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value
        }, theme)
        await page.evaluate(() => document.fonts.ready)
        const view = await page.evaluate(() => ({
          background: getComputedStyle(document.body).backgroundColor,
          width: innerWidth,
          contentWidth: document.documentElement.scrollWidth,
          aboutColumns: getComputedStyle(document.querySelector(".about") as Element)
            .gridTemplateColumns,
          words: document.querySelector(".about")?.textContent,
        }))
        expect(view.background).toBe(theme === "dark" ? "rgb(14, 17, 22)" : "rgb(255, 255, 255)")
        expect(view.contentWidth).toBeLessThanOrEqual(view.width + 1)
        expect(view.words).toContain(path)
        if (width === 390) expect(view.aboutColumns.split(" ")).toHaveLength(1)
        expect(errors).toEqual([])
      } finally {
        await browser.close()
      }
    })
