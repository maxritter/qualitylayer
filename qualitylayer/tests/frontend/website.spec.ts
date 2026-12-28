import { execFile } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import type { Server } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import AxeBuilder from "@axe-core/playwright"
import { expect, type Locator, test } from "@playwright/test"

test.use({ reducedMotion: "reduce" })

/**
 * The real picture arrived, at the size it was made for: a phone (640 px or less) takes the portrait cut, a
 * desktop the full-width one (the files are re-exported as the product changes, so the check is the size
 * class, not an exact width).
 */
async function expectLoadedPicture(image: Locator, phone: boolean): Promise<void> {
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0)))
    .toBeGreaterThan(phone ? 700 : 2000)
}

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
  )
})

test("Website steps read in order, open readable originals and restore keyboard focus", async ({
  page,
}) => {
  await page.goto("/")
  // The tour lists the three steps, each beside its own screen, then the pull request.
  const tour = page.locator("ol.ed-tour")
  await expect(tour.locator(":scope > li")).toHaveCount(4)
  expect(
    await tour.locator(":scope > li").evaluateAll((rows) => rows.map((row) => row.id)),
  ).toEqual(["plan", "implement", "verify", "pull-request"])
  await expect(tour.getByRole("heading", { level: 3 })).toHaveText(["Plan", "Implement", "Verify"])
  const preview = page.getByRole("button", { name: "Enlarge Plan", exact: true })
  await preview.scrollIntoViewIfNeeded()
  await preview.press("Enter")
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  const image = dialog.locator("img")
  // A phone (640 px or less) gets the portrait cut made for it; the link below opens the original.
  const phone = (page.viewportSize()?.width ?? 1440) <= 640
  await expectLoadedPicture(image, phone)
  await expect(dialog.getByRole("link", { name: "Open the full-size image" })).toHaveAttribute(
    "href",
    /plan-(light|dark)\.webp$/,
  )
  await expect(dialog.getByRole("link", { name: "Open the full-size image" })).toHaveAttribute(
    "target",
    "_blank",
  )
  expect(
    await dialog.evaluate((element) => {
      const r = element.getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
    }),
  ).toBe(true)
  await page.keyboard.press("Escape")
  await expect(preview).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  for (const control of await page.locator("header button:visible").all()) {
    expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  }
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()
  expect(axe.violations).toEqual([])
})

test.describe("Website explanatory motion", () => {
  test.use({ reducedMotion: "no-preference" })

  test("download, film, keyboard chapter selection and screenshot framing survive still states", async ({
    page,
  }, info) => {
    await page.goto("/")
    const hero = page.locator(".sx-hero")
    await expect(hero.getByRole("link", { name: /Download/ }).first()).toHaveAttribute(
      "href",
      /download|releases/,
    )
    await expect(hero.locator("code")).toHaveCount(0)
    const watch = hero.getByRole("link", { name: /^Watch the film/ })
    await expect(watch).toBeVisible()
    await expect(watch).toHaveAttribute("href", /^https:\/\//)
    await expect(watch).toHaveAttribute("target", "_blank")
    await expect(watch).toHaveAttribute("rel", "noopener noreferrer")
    const filmUrl = await watch.getAttribute("href")
    if (!filmUrl) throw new Error("The film link has no destination")
    await page.context().route(filmUrl, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Film destination fixture</title>",
      }),
    )
    const opened = page.waitForEvent("popup")
    await watch.press("Enter")
    const film = await opened
    await expect(film).toHaveURL(filmUrl)
    await film.close()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(watch).toBeFocused()
    await page.screenshot({ path: info.outputPath("hero.png") })

    // Also in the App is one vertical tab list: arrow keys, Home and End move the chosen feature.
    const features = page.getByRole("tablist", { name: "Also in the App" })
    const board = features.getByRole("tab", { name: /^Board/ })
    await board.scrollIntoViewIfNeeded()
    await board.focus()
    for (const [key, name] of [
      ["ArrowDown", "Home"],
      ["End", "Settings"],
      ["Home", "Board"],
    ] as const) {
      await page.keyboard.press(key)
      const chosen = features.getByRole("tab", { name: new RegExp(`^${name}`) })
      await expect(chosen).toHaveAttribute("aria-selected", "true")
      await expect(chosen).toBeFocused()
      await expect(features.locator('[role="tab"][aria-selected="true"]')).toHaveCount(1)
      await expect(page.getByRole("tabpanel", { name: new RegExp(`^${name}`) })).toBeVisible()
    }
    const plan = page.locator("#plan")
    const image = plan.locator(".ed-inline img")
    await image.scrollIntoViewIfNeeded()
    await expectLoadedPicture(image, (page.viewportSize()?.width ?? 1440) <= 640)
    await expect(image).toHaveAttribute("src", /\/product\/plan-(light|dark)\.webp$/)
    await image.evaluate((el) =>
      Promise.all(el.getAnimations().map((animation) => animation.finished)),
    )
    await expect(image).toHaveCSS("transform", "none")
    await page.screenshot({ path: info.outputPath("plan.png") })
    await page.emulateMedia({ reducedMotion: "reduce" })
    await expect(page.getByRole("button", { name: "Replay prompt" })).toHaveCount(0)
    await expect(image).toHaveCSS("transform", "none")
    await expect(image).toHaveCSS("transition-duration", "0s")
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
})

test.describe("Website without JavaScript", () => {
  test.use({ javaScriptEnabled: false })
  let output: string | undefined
  let server: { httpServer: Pick<Server, "address">; close(): Promise<void> } | undefined
  let origin: string

  test.beforeAll(async () => {
    test.setTimeout(90_000)
    const site = resolve(import.meta.dirname, "../../../docs/site")
    const websiteVite = pathToFileURL(resolve(site, "node_modules/vite/dist/node/index.js")).href
    const { preview } = await import(websiteVite)
    output = await mkdtemp(join(tmpdir(), "ql-website-no-js-"))
    const outDir = join(output, "dist")
    const vite = pathToFileURL(join(site, "node_modules/vite/dist/node/index.js")).href
    // Release compiler memory before the browser opens.
    await promisify(execFile)(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import {build} from ${JSON.stringify(vite)}; await build(JSON.parse(process.argv[1]));`,
        JSON.stringify({
          root: site,
          configFile: join(site, "vite.config.ts"),
          mode: "production",
          cacheDir: join(output, "cache"),
          logLevel: "warn",
          build: { outDir, emptyOutDir: true },
        }),
      ],
      {
        cwd: site,
        env: { ...process.env, INDEXNOW_DISABLE: "1", NODE_OPTIONS: "--max-old-space-size=2048" },
        timeout: 90_000,
        maxBuffer: 2 * 1024 * 1024,
      },
    )
    const started: NonNullable<typeof server> = await preview({
      configFile: false,
      root: site,
      build: { outDir },
      preview: { host: "127.0.0.1", port: 0, open: false },
    })
    server = started
    const address = started.httpServer.address()
    if (address === null || typeof address === "string")
      throw new Error("No private website preview port")
    origin = `http://127.0.0.1:${address.port}`
  })

  test.afterAll(async () => {
    try {
      await server?.close()
    } finally {
      if (output) await rm(output, { recursive: true, force: true })
    }
  })

  test("keeps the hero, screenshot and download readable", async ({ page }, info) => {
    const desktop = page.viewportSize() ?? { width: 1440, height: 1000 }
    for (const viewport of [desktop, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      const response = await page.goto(origin)
      expect(response?.status()).toBe(200)
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/software factor/i)
      const download = page
        .locator("#top")
        .getByRole("link", { name: "Download the App", exact: true })
      await expect(download).toBeVisible()
      await expect(download).toHaveAttribute("href", "/download")
      const image = page.locator("#top").getByRole("img", {
        name: /^QualityLayer’s App walking through Plan, Implement and Verify/,
      })
      await image.scrollIntoViewIfNeeded()
      await expectLoadedPicture(image, viewport.width <= 640)
      const picture = await image.evaluate((el: HTMLImageElement) => ({
        src: el.currentSrc,
        width: el.naturalWidth,
        height: el.naturalHeight,
        dark: matchMedia("(prefers-color-scheme: dark)").matches,
      }))
      expect(picture.src).toContain(viewport.width <= 640 ? "/hero/your-turn-" : "/product/plan-")
      expect(picture.src.endsWith(picture.dark ? "-dark.webp" : "-light.webp")).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await info.attach(`no-js-${viewport.width}`, {
        body: JSON.stringify({ viewport, ...picture }),
        contentType: "application/json",
      })
      await page.screenshot({ path: info.outputPath(`static-website-${viewport.width}.png`) })
      await download.click()
      await expect(page).toHaveURL(`${origin}/download`)
      await expect(page.getByRole("heading", { level: 1 })).toContainText("QualityLayer App")
    }
  })
})
