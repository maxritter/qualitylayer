// Pages real agents drew, in the App's frame in a real browser: on the App's ground and in its column, a
// card where they cannot be read on it, and the App's colours where the page took the start's variables.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { templateText } from "#workflow"
import { type Browser, findChrome, launchChrome, type Page } from "../../scripts/chrome.ts"
import { withTokens } from "../../src/core/artifact/tokens.ts"
import { renderArtifacts, type ShotDiagnostics } from "../../src/server/render.ts"
import { inAppLook, PAGE_BLEED, type PageLook } from "../../src/ui/steps/stop/page-look.ts"

const chrome = findChrome()
let browser: Browser | null = null
beforeAll(async () => {
  if (chrome) browser = await launchChrome(chrome)
})
afterAll(async () => {
  await browser?.close()
})

const look = (ground: string, text: string): PageLook => ({
  "--page-ground": ground,
  "--page-text": text,
  "--page-muted": text,
  "--page-line": "#888888",
  "--page-soft": ground,
  "--page-accent": "#2076c5",
  "--page-on-accent": "#ffffff",
  "--page-new": ground,
  "--page-good": "#1e7a4c",
  "--page-bad": "#cb2a2f",
})
const LIGHT = look("#ffffff", "#171717")
const DARK = look("#191c21", "#cbd0d7")

const drawn = (name: string) =>
  Bun.file(join(import.meta.dir, `../fixtures/stop-pages/${name}.page.txt`)).text()
const started = () =>
  withTokens(templateText("page") ?? "", null).replace("<h1></h1>", "<h1>Say it</h1>")

/** The page in a frame 1000 px wide, dressed for one theme, as the App's own frame gives it the theme. */
async function shown(html: string, theme: "light" | "dark", hidden = ""): Promise<Page> {
  if (browser === null) throw new Error("no Chrome")
  const page = await browser.open("about:blank")
  const themed = html.replace(
    /<html\b/i,
    `<html data-theme="${theme}" style="color-scheme:${theme}"`,
  )
  const source = inAppLook(themed, theme === "dark" ? DARK : LIGHT)
  await page.evaluate(`(() => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "${hidden}border:0;width:1000px;height:800px";
    addEventListener("message", (event) => { if (event.data?.kind === "column") window.column = event.data });
    frame.addEventListener("load", () => { window.ready = true });
    frame.srcdoc = ${JSON.stringify(source).replaceAll("</script", "<\\/script")};
    document.body.append(frame);
  })()`)
  await page.waitFor(`window.ready === true && ${hidden ? "true" : "window.column !== undefined"}`)
  return page
}

const seen = (page: Page) =>
  page.evaluate<{
    ground: string
    body: string
    text: string
    heading: number
    column: object
  }>(`(() => {
    const doc = document.querySelector("iframe").contentDocument, css = (el) => getComputedStyle(el);
    const { left, width } = window.column;
    return {
      ground: css(doc.documentElement).backgroundColor,
      body: css(doc.body).backgroundColor,
      text: css(doc.body).color,
      heading: Math.round(doc.querySelector("h1").getBoundingClientRect().left),
      top: Math.round(doc.querySelector("h1").getBoundingClientRect().top),
      column: { left, width },
    };
  })()`)

const NONE = "rgba(0, 0, 0, 0)"

describe.skipIf(!chrome)("a drawn page in the App", () => {
  test("a ground close to the App's gives way to it, and the page begins at the App's column", async () => {
    for (const theme of ["light", "dark"] as const) {
      const at = await seen(await shown(await drawn("filter-bar"), theme))
      expect(at.body, theme).toBe(NONE)
      expect(at.ground, theme).toBe(theme === "dark" ? "rgb(25, 28, 33)" : "rgb(255, 255, 255)")
      expect(at, theme).toMatchObject({
        heading: PAGE_BLEED,
        top: PAGE_BLEED,
        column: { left: PAGE_BLEED, width: 640 },
      })
    }
  })

  test("a page that had no layout yet is fitted as soon as it has one, not only when it loaded", async () => {
    // A frame of its own process runs the page's scripts first and is laid out after them.
    const page = await shown(await drawn("filter-bar"), "light", "display:none;")
    await page.evaluate(`(() => {
      window.column = undefined;
      document.querySelector("iframe").style.display = "block";
    })()`)
    await page.waitFor("window.column !== undefined")
    expect(await seen(page)).toMatchObject({ heading: PAGE_BLEED, top: PAGE_BLEED })
  })

  test("a page made for light only is a card of its own in the dark theme", async () => {
    const page = await shown(await drawn("root-cause"), "light")
    expect(await seen(page)).toMatchObject({ body: NONE, heading: PAGE_BLEED })
    // The person switches the theme: the same page, without loading again.
    await page.evaluate(`(() => {
      window.column = undefined;
      document.querySelector("iframe").contentDocument.body.dataset.kept = "yes";
      document.querySelector("iframe").contentWindow.postMessage({ type: "ql:artifact", kind: "mode", theme: "dark", look: ${JSON.stringify(DARK)} }, "*");
    })()`)
    await page.waitFor("window.column !== undefined")
    const card = await seen(page)
    expect(card).toMatchObject({ body: "rgb(247, 249, 252)", ground: "rgb(25, 28, 33)" })
    expect(card.heading).toBeGreaterThan(PAGE_BLEED)
    expect(card.column).toEqual({ left: PAGE_BLEED, width: 844 })
    expect(
      await page.evaluate(`document.querySelector("iframe").contentDocument.body.dataset.kept`),
    ).toBe("yes")
  })

  test("a page that keeps the start's variables takes the App's own colours", async () => {
    const at = await seen(await shown(started(), "dark"))
    expect(at).toMatchObject({ text: "rgb(203, 208, 215)", heading: PAGE_BLEED })
  })

  test("a page with a colour of its own keeps it", async () => {
    const html =
      "<!doctype html><html><head><style>body{background:#0b3d91;color:#fff;margin:0}</style></head><body><main><h1>Blue</h1><p>Words</p></main></body></html>"
    expect((await seen(await shown(html, "light"))).body).toBe("rgb(11, 61, 145)")
  })

  test("the render check knows a page that stays light in the dark theme", async () => {
    const found = async (html: string) => {
      const said: ShotDiagnostics[] = []
      await renderArtifacts(chrome as string, [
        {
          html,
          spec: {
            width: 900,
            theme: "dark",
            probeResponsive: true,
            onDiagnostics: (each) => said.push(each),
          },
        },
      ])
      return said[0]?.staysLight === true
    }
    expect(await found(await drawn("root-cause"))).toBe(true)
    expect(await found(await drawn("filter-bar"))).toBe(false)
    expect(await found(started())).toBe(false)
  })
})
