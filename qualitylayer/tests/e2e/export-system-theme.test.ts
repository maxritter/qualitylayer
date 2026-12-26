// An exported or shared page in the reader's own browser: with both looks it opens in their system's theme
// and its switch turns it over, without a dark look it stays the light sheet it was written for.

import { afterAll, beforeAll, expect, test } from "bun:test"
import type { Browser } from "@playwright/test"
import type { ExportPage } from "../../src/core/export/types.ts"
import type { Ctx } from "../../src/ctx.ts"
import { exportFile } from "../../src/server/export-files.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"
const ctx = { env: { get: () => undefined } } as unknown as Ctx
let browser: Browser
beforeAll(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: chrome as string, headless: true })
})
afterAll(() => browser?.close())

const page = (css: string, script = ""): ExportPage => ({
  ...{ title: "Tide", width: 900 },
  html: `<!doctype html><html lang="en"><head><style>${css}</style></head><body><h1 id="t">High water</h1><a id="a" href="#t">Low</a>${script}</body></html>`,
})
const text: ExportPage = { ...page(""), kind: "document", html: "<h1 id='t'>Plan</h1><p>Body</p>" }

const BOTH = "body{background:#fff;color:#111}[data-theme=dark] body{background:#101820;color:#eee}"
const ASKS = "@media (prefers-color-scheme:dark){body{background:#101820;color:#eee}}"
const PARTS = `${BOTH}${ASKS.replace("#101820", "#201018")}`
const OWN = "h1{padding:4px;border:1px solid #ccc;background:#fff}"

async function file(...pages: ExportPage[]): Promise<string> {
  const made = await exportFile(ctx, { format: "html", title: "Tide", name: "tide", pages })
  if (!made.ok) throw new Error(made.error.message)
  return Buffer.from(made.data.base64, "base64").toString()
}

/** The lightness of the heading's ink and of what stands behind it, from 0 to 255. */
async function seen(html: string, colorScheme: "light" | "dark", turned = false) {
  const context = await browser.newContext({ colorScheme })
  try {
    const shown = await context.newPage()
    await shown.setContent(html)
    if (turned) await shown.locator("[data-ql-theme-toggle]").click()
    return await shown.evaluate(() => {
      const canvas = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D
      const read = (color: string) => {
        canvas.clearRect(0, 0, 1, 1)
        canvas.fillStyle = color
        canvas.fillRect(0, 0, 1, 1)
        return Array.from(canvas.getImageData(0, 0, 1, 1).data)
      }
      const heading = document.querySelector("#t") as Element
      let behind: Element | null = heading
      while (behind && read(getComputedStyle(behind).backgroundColor)[3] === 0)
        behind = behind.parentElement
      const scheme = getComputedStyle(document.documentElement).colorScheme
      const ground = behind ? read(getComputedStyle(behind).backgroundColor) : null
      return {
        ink: read(getComputedStyle(heading).color)[1] as number,
        ground: ground ? (ground[1] as number) : scheme.startsWith("dark") ? 18 : 255,
        switches: document.querySelectorAll("[data-ql-theme-toggle]").length,
      }
    })
  } finally {
    await context.close()
  }
}
const isDark = ({ ink, ground }: { ink: number; ground: number }) => {
  expect(Math.abs(ink - ground)).toBeGreaterThan(120)
  return ground < ink
}

test.skipIf(skip)(
  "a page with both looks opens as the system is, and its switch turns it",
  async () => {
    const live = page(BOTH, "<script>1</script>")
    for (const [name, html] of [
      ["a page", await file(page(BOTH))],
      ["a page with scripts", await file(live)],
      ["a page that names both ways", await file(page(PARTS))],
      ["text", await file(text)],
    ] as const) {
      expect(isDark(await seen(html, "light")), name).toBe(false)
      expect(isDark(await seen(html, "dark")), name).toBe(true)
      expect(isDark(await seen(html, "light", true)), name).toBe(true)
      expect(isDark(await seen(html, "dark", true)), name).toBe(false)
    }
  },
)

test.skipIf(skip)("a page that only asks the system follows it, without a switch", async () => {
  const html = await file(page(ASKS))
  expect(await seen(html, "light")).toMatchObject({ switches: 0, ground: 255 })
  const dark = await seen(html, "dark")
  expect(dark.switches).toBe(0)
  expect(isDark(dark)).toBe(true)
})

test.skipIf(skip)(
  "a page without a dark look stays light, also beside one that turns",
  async () => {
    const alone = await file(page(OWN))
    for (const system of ["light", "dark"] as const)
      expect(await seen(alone, system)).toMatchObject({ switches: 0, ground: 255 })
    const beside = await file(page(OWN), text)
    expect(isDark(await seen(beside, "dark"))).toBe(false)
    expect((await seen(beside, "dark")).switches).toBe(1)
  },
)
