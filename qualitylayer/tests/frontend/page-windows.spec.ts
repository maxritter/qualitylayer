// A window a page opens over itself (a dialog, a layer fixed over everything) stands where the person
// looks: in the viewer the page's own window is as tall as the whole page.

import { expect, test } from "./fixtures.ts"

const CHECKOUT = "/app-demo/#/artifact/pay/.qualitylayer%2Fartifacts%2Fcheckout%2Findex.html"
const PARTS = `<div style="height:5200px"></div><p><button id="ask">Enlarge</button> <button id="own">Own layer</button></p><div style="height:4200px"></div>
<dialog id="dlg"><h2>Picture, enlarged</h2><img alt="A chart" width="600" height="380" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"><p><button id="shut">Close</button></p></dialog>
<div id="layer" hidden style="position:fixed;inset:0;display:grid;place-items:center;background:#0008"><section role="document" style="background:#fff;color:#000;padding:40px"><h2>Own window</h2><button id="gone">Done</button></section></div>
<style>#layer[hidden]{display:none!important}</style>`

for (const colorScheme of ["light", "dark"] as const)
  test(`a window of the page opens in view, far down a long page, ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(CHECKOUT)
    const frame = page.frameLocator('[data-testid="artifact-page-frame"]')
    await expect(frame.locator("h1, h2").first()).toBeVisible()
    await frame.locator("body").evaluate((body, parts) => {
      body.insertAdjacentHTML("beforeend", parts)
      const at = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
      at("ask").onclick = () => at<HTMLDialogElement>("dlg").showModal()
      at("shut").onclick = () => at<HTMLDialogElement>("dlg").close()
      at("own").onclick = () => (at("layer").hidden = false)
      at("gone").onclick = () => (at("layer").hidden = true)
    }, PARTS)
    for (const [opens, shown, closes] of [
      ["#ask", "#dlg", "#shut"],
      ["#own", "#layer section", "#gone"],
    ] as const) {
      await frame.locator(opens).scrollIntoViewIfNeeded()
      await frame.locator(opens).click()
      const box = frame.locator(shown)
      await expect(box).toBeInViewport({ ratio: 1 })
      await page.waitForTimeout(300)
      await expect(box).toBeInViewport({ ratio: 1 })
      // The page behind stays put, and the window closes from where it stands.
      const before = await box.boundingBox()
      await box.hover()
      await page.mouse.wheel(0, 900)
      expect(await box.boundingBox()).toEqual(before)
      await frame.locator(closes).click()
      await expect(box).toBeHidden()
    }
    // Opened again elsewhere it stands there.
    await frame.locator("#ask").evaluate((el) => document.body.prepend(el))
    await frame.locator("#ask").scrollIntoViewIfNeeded()
    await frame.locator("#ask").click()
    await expect(frame.locator("#dlg")).toBeInViewport({ ratio: 1 })
    await page.keyboard.press("Escape")
    await expect(frame.locator("#dlg")).toBeHidden()
  })
