// A page that shows nothing, in a real browser: the class QualityLayer puts on the root cannot hide it,
// and a page that is blank for another reason is found, with the theme and the cause.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type Browser, findChrome, launchChrome, type Page } from "../../scripts/chrome.ts"
import { BLANK } from "../../src/core/artifact/lasting-new.ts"
import { packArtifactPage } from "../../src/core/artifact/pack.ts"
import { PAGE_PAINT, type PagePaint } from "../../src/core/artifact/page-paint.ts"
import { SET_PAGE_THEME } from "../../src/core/artifact/page-theme.ts"
import { injectInteractiveThemeToggle } from "../../src/core/export/theme-toggle.ts"
import { renderArtifacts, type ShotDiagnostics } from "../../src/server/render.ts"
import { FERRY } from "../fixtures/ferry-pages.ts"

const chrome = findChrome()
let browser: Browser | null = null
beforeAll(async () => {
  if (chrome) browser = await launchChrome(chrome)
})
afterAll(async () => {
  await browser?.close()
})

async function opened(css: string, body = "<main>Ferry</main>"): Promise<Page> {
  if (browser === null) throw new Error("no Chrome")
  const page = await browser.open("about:blank")
  await page.evaluate(
    `document.write(${JSON.stringify(`<!doctype html><head><style>${css}</style></head><body>${body}</body>`)}); document.close(); ${SET_PAGE_THEME}("dark")`,
  )
  return page
}
const paint = (page: Page) => page.evaluate<PagePaint>(`${PAGE_PAINT}()`)
const styleOf = (page: Page, selector: string, name: string) =>
  page.evaluate<string>(
    `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).getPropertyValue(${JSON.stringify(name)}).trim()`,
  )

describe.skipIf(chrome === null)("the theme on a page's root", () => {
  test.each([
    ["display", "display:none"],
    ["display, by force", "display:none!important"],
    ["visibility", "visibility:hidden"],
    ["opacity", "opacity:0"],
    ["its size", "width:0;height:0;overflow:hidden"],
    ["its place", "position:absolute;left:-9999px"],
    ["a transform", "transform:scale(0)"],
    ["its room", "padding:80px"],
    ["its room, from a token", "--p:80px;padding:var(--p)"],
  ])("a page's own .dark rule does not touch the root's box: %s", async (_, rule) => {
    const page = await opened(`.dark{${rule}}`)
    const plain = await opened("")
    const box = "JSON.stringify(document.querySelector('main').getBoundingClientRect())"
    expect(await page.evaluate<string>(box)).toBe(await plain.evaluate<string>(box))
    expect(await paint(page)).toEqual({ shows: true, content: true })
  })

  test("the rule still holds for the page's parts, with its weight and its neighbours", async () => {
    const page = await opened(
      ".band{display:grid}.dark,.quiet{display:none}.band.late{display:flex}@media screen{.dark{opacity:0}}",
      '<p class="dark">Night</p><p class="quiet">Quiet</p><p class="band dark late">Band</p><p id="day">Day</p>',
    )
    expect(await styleOf(page, "p.dark", "display")).toBe("none")
    expect(await styleOf(page, "p.dark", "opacity")).toBe("0")
    expect(await styleOf(page, ".quiet", "display")).toBe("none")
    expect(await styleOf(page, ".late", "display")).toBe("flex")
    expect(await styleOf(page, "html", "opacity")).toBe("1")
  })

  test("a page that takes its colours from .dark on the root keeps them, and its own root rules", async () => {
    const page = await opened(
      ".dark{--ink:#eee;background:#111;display:none}html{height:100%}html.dark{font-size:20px}.dark main{color:var(--ink)}",
    )
    expect(await styleOf(page, "html", "--ink")).toBe("#eee")
    expect(await styleOf(page, "html", "background-color")).toBe("rgb(17, 17, 17)")
    expect(await styleOf(page, "html", "font-size")).toBe("20px")
    expect(await styleOf(page, "main", "color")).toBe("rgb(238, 238, 238)")
    expect(await styleOf(page, "html", "display")).toBe("block")
  })

  test("a stylesheet that arrives later is held to it too", async () => {
    const page = await opened("")
    await page.evaluate(
      `document.body.insertAdjacentHTML("beforeend", "<style>.dark{display:none}</style>")`,
    )
    await page.waitFor(`getComputedStyle(document.documentElement).display === "block"`)
    expect((await paint(page)).shows).toBe(true)
  })
})

test.skipIf(chrome === null)("an exported file keeps its page in the dark theme", async () => {
  const page = await opened("")
  await page.evaluate(
    `document.open(); document.write(${JSON.stringify(
      injectInteractiveThemeToggle(FERRY.darkPictures),
    )}); document.close()`,
  )
  await page.evaluate(
    `document.documentElement.dataset.theme === "dark" || document.querySelector("[data-ql-theme-toggle]").click()`,
  )
  expect(await styleOf(page, "html", "display")).toBe("block")
  expect(await styleOf(page, "p.dark", "display")).toBe("block")
  expect(await styleOf(page, "p.light", "display")).toBe("none")
})

describe.skipIf(chrome === null)("what a page shows", () => {
  test.each([
    ["words", "<p>Ferry</p>"],
    ["a drawing", '<svg width="40" height="40"><circle r="20"/></svg>'],
    ["a canvas", "<canvas></canvas>"],
    ["a control", "<button></button>"],
    ["a drawn box", '<div style="width:40px;height:40px;background:#333"></div>'],
    ["a shadow root", '<div id="host"></div>'],
  ])("%s count", async (_, body) => {
    const page = await opened("", body)
    await page.evaluate(
      `document.querySelector("#host")?.attachShadow({ mode: "open" }).append("Ferry")`,
    )
    expect((await paint(page)).shows).toBe(true)
  })

  // What stands outside the flow gives the box around it no height.
  test.each([
    ["a slide over the page", "body{margin:0;overflow:hidden}main{position:absolute;inset:0}"],
    ["an app shell", "html,body{margin:0;overflow:hidden}main{position:fixed;inset:0}"],
    ["a page that never scrolls sideways", "body{overflow-x:hidden}main{position:absolute;top:0}"],
    ["words that leave a closed box", "body{height:0;overflow:hidden}main{position:absolute}"],
  ])("%s counts", async (_, css) => {
    expect(await paint(await opened(css))).toEqual({ shows: true, content: true })
  })

  test("words count wherever they stand outside a closed box", async () => {
    const box = (own: string, words: string) =>
      `<div style="height:0;overflow:hidden;${own}"><p style="${words}">Ferry</p></div>`
    const shows = async (own: string, words: string) =>
      (await paint(await opened("", box(own, words)))).shows
    expect(await shows("", "position:absolute")).toBe(true)
    expect(await shows("position:relative", "position:fixed")).toBe(true)
    expect(await shows("position:relative", "position:absolute")).toBe(false)
    expect(await shows("transform:scale(1)", "position:fixed")).toBe(false)
  })

  test("a page drawn only with a gradient or a coloured area shows it, in the page's own colour nothing", async () => {
    const sky = async (background: string, page = "") =>
      (await paint(await opened(page, `<div style="height:100vh;background:${background}"></div>`)))
        .shows
    expect(await sky("linear-gradient(teal,navy)")).toBe(true)
    expect(await sky("teal")).toBe(true)
    expect(await sky("#fff")).toBe(false)
    expect(await sky("#111", "body{background:#111}")).toBe(false)
  })

  test.each([
    ["nothing visible", "main{visibility:hidden}"],
    ["words outside the page", "main{position:absolute;left:-9999px}"],
    ["words in a closed box", "main{height:0;overflow:hidden}"],
    ["words in a closed page", "html{overflow:hidden}body{height:0;overflow:hidden}"],
  ])("%s does not", async (_, css) => {
    expect(await paint(await opened(css))).toEqual({ shows: false, content: true })
  })

  test("an empty page is not a page that lost its content", async () => {
    expect(await paint(await opened("", ""))).toEqual({ shows: false, content: false })
  })
})

test.skipIf(chrome === null)("an artifact made with Create blank shows how to begin", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-blank-"))
  try {
    await Bun.write(join(root, "index.html"), BLANK)
    const packed = await packArtifactPage(root, "index.html", async () => "")
    if (!packed.ok || browser === null) throw new Error("no page")
    const page = await browser.open("about:blank")
    await page.evaluate(`document.write(${JSON.stringify(packed.data.html)}); document.close()`)
    expect(await paint(page)).toEqual({ shows: true, content: true })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test.skipIf(chrome === null)(
  "a picture reports the page that shows nothing, its theme and the cause, and no other",
  async () => {
    const said: Record<string, string | undefined> = {}
    const { scriptGivesUp: _, ...pages } = FERRY
    const jobs = Object.entries(pages).flatMap(([name, html]) =>
      (["light", "dark"] as const).map((theme) => ({
        html,
        spec: {
          width: 900,
          theme,
          height: 600,
          probeBlank: true,
          onDiagnostics: (found: ShotDiagnostics) => {
            if (found.blank !== undefined) said[`${name} ${theme}`] = found.blank
          },
        },
      })),
    )
    await renderArtifacts(chrome as string, jobs)
    expect(said).toEqual({
      "hiddenInDark dark": '<body> has display: none, from the rule "html[data-theme="dark"] body"',
      "scriptStops light": '<body> has opacity: 0, from the rule "body"',
      "scriptStops dark": '<body> has opacity: 0, from the rule "body"',
    })
  },
  60_000,
)
