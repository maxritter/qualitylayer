// The big diagram card (a diagram of the Plan, opened fullscreen from the Reader) in a real browser: it opens
// fitted and centred; a left drag pans it (and never selects text); the wheel and a pinch zoom around the
// pointer; the arrow keys pan; the buttons and + − zoom around the centre and 0 fits. Max reported a
// card that cut the diagram off at 125 % and could not be moved at all (9 November 2026).

import type { Locator, Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { TASK_DEMO } from "./task-helpers.ts"

type Box = { x: number; y: number; width: number; height: number }

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox()
  if (found === null) throw new Error("no box")
  return found
}

/** Open a diagram of the Plan in the big card. */
async function openBig(page: Page) {
  await page.goto(`/app-demo/?moment=plan-approve#/task/${TASK_DEMO}/01-plan.md/diagrams`)
  await page
    .getByTestId("mermaid")
    .filter({ hasText: "Gateway and service" })
    .first()
    .getByRole("button", { name: "Open the diagram fullscreen", exact: true })
    .click()
  const dialog = page.getByTestId("diagram-fullscreen")
  await expect(dialog).toBeVisible()
  const viewport = dialog.getByTestId("diagram-viewport")
  const layer = viewport.locator(".q-panzoom-layer")
  // The drawing is placed once Mermaid's SVG is measured.
  await expect(viewport.locator("svg").first()).toBeVisible()
  await expect(layer).not.toHaveCSS("visibility", "hidden")
  await settled(dialog)
  return { dialog, viewport, layer, zoom: dialog.getByTestId("diagram-zoom") }
}

/** The card's own opening animation and the view's easing have ended, so boxes can be compared. */
async function settled(dialog: Locator): Promise<void> {
  await dialog.evaluate((element) =>
    Promise.all(
      element
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => {})),
    ),
  )
}

const centre = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })

test("a left drag pans, with grab and grabbing, and never selects text", async ({ page }) => {
  const { dialog, viewport, layer, zoom } = await openBig(page)
  await dialog.getByRole("button", { name: "Zoom in" }).click()
  await expect(zoom).toHaveText("125%")
  await settled(dialog)
  const label = viewport.getByText("Today", { exact: true }).first()
  await expect(viewport).toHaveCSS("cursor", "grab")
  // A double-click on a word still selects it.
  await label.dblclick()
  expect(await page.evaluate(() => String(getSelection()).trim())).toBe("Today")

  const before = await box(layer)
  const start = centre(await box(label))
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x - 120, start.y + 40, { steps: 8 })
  await expect(viewport).toHaveAttribute("data-panning", "true")
  await expect(viewport).toHaveCSS("cursor", "grabbing")
  expect(await page.evaluate(() => String(getSelection()))).toBe("")
  await page.mouse.up()
  await expect(viewport).toHaveCSS("cursor", "grab")
  const after = await box(layer)
  expect(after.x).toBeCloseTo(before.x - 120, 0)
  expect(after.y).toBeCloseTo(before.y + 40, 0)
  expect(await page.evaluate(() => String(getSelection()))).toBe("")
})

test("the wheel zooms around the pointer, a pinch too, and the page behind does not scroll", async ({
  page,
}) => {
  const { viewport, zoom } = await openBig(page)
  // A point inside a node: its place in the node must not change while the drawing zooms around it.
  const node = viewport
    .locator("g.node", { hasText: "Gateway and service" })
    .locator("rect")
    .first()
  const first = await box(node)
  const pointer = { x: first.x + first.width * 0.3, y: first.y + first.height * 0.7 }
  const place = async () => {
    const now = await box(node)
    return {
      x: (pointer.x - now.x) / now.width,
      y: (pointer.y - now.y) / now.height,
      width: now.width,
    }
  }
  // What the page sees of each wheel by the time it bubbles to the window: the drawing took it, so the
  // page behind (and the browser's own zoom, for a pinch) must not act on it.
  await page.evaluate(() => {
    const seen: boolean[] = []
    Object.assign(window, { wheelsPrevented: seen })
    window.addEventListener("wheel", (event) => seen.push(event.defaultPrevented), {
      passive: true,
    })
  })
  await page.mouse.move(pointer.x, pointer.y)
  const was = await place()

  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await place()).width).toBeGreaterThan(was.width * 1.2)
  const zoomedIn = await place()
  expect(Number.parseInt((await zoom.textContent()) ?? "0", 10)).toBeGreaterThan(120)
  expect(zoomedIn.x).toBeCloseTo(was.x, 1)
  expect(zoomedIn.y).toBeCloseTo(was.y, 1)

  await page.mouse.wheel(0, 100)
  await expect(zoom).toHaveText("100%")
  const zoomedOut = await place()
  expect(zoomedOut.x).toBeCloseTo(was.x, 1)
  expect(zoomedOut.y).toBeCloseTo(was.y, 1)

  // A trackpad's pinch reaches the page as a wheel with Ctrl held.
  await page.keyboard.down("Control")
  await page.mouse.wheel(0, -12)
  await page.keyboard.up("Control")
  await expect.poll(async () => (await place()).width).toBeGreaterThan(was.width * 1.05)
  const pinched = await place()
  expect(pinched.x).toBeCloseTo(was.x, 1)
  expect(pinched.y).toBeCloseTo(was.y, 1)

  const prevented = await page.evaluate(
    () => (window as unknown as { wheelsPrevented: boolean[] }).wheelsPrevented,
  )
  expect(prevented.length).toBeGreaterThanOrEqual(3)
  expect(prevented.every(Boolean)).toBe(true)
})

test("a link in the drawing is clicked, and the click that ends a drag is not", async ({
  page,
}) => {
  const { viewport, layer } = await openBig(page)
  // Mermaid's strict mode draws no links; this stands in for one, to show a pan leaves clicks alone.
  await layer.evaluate((element) => {
    const link = document.createElement("a")
    link.href = "#stand-in"
    link.textContent = "stand-in link"
    link.dataset.testid = "stand-in"
    link.style.cssText = "position:absolute;left:8px;top:8px;background:#fff;padding:2px 6px"
    link.addEventListener("click", (event) => {
      event.preventDefault()
      const clicks = Number(element.getAttribute("data-clicks") ?? "0")
      element.setAttribute("data-clicks", String(clicks + 1))
    })
    element.append(link)
  })
  const link = viewport.getByTestId("stand-in")
  await expect(viewport).toHaveCSS("cursor", "grab")
  await expect(link).toHaveCSS("cursor", "pointer")
  await link.click()
  await expect(layer).toHaveAttribute("data-clicks", "1")
  const at = centre(await box(link))
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 80, at.y + 30, { steps: 6 })
  await page.mouse.up()
  await expect(layer).toHaveAttribute("data-clicks", "1")
})
