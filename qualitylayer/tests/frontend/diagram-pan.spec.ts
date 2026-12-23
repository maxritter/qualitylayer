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

/** How far, in pixels, the drawing's centre is from the frame's, on the farther axis. */
async function offCentre(layer: Locator, frame: Box): Promise<number> {
  const drawing = centre(await box(layer))
  const middle = centre(frame)
  return Math.max(Math.abs(drawing.x - middle.x), Math.abs(drawing.y - middle.y))
}

test("opens fitted and centred, and Fit and 0 bring it back from anywhere", async ({ page }) => {
  const { dialog, viewport, layer, zoom } = await openBig(page)
  await expect(zoom).toHaveText("100%")
  const frame = await box(viewport)
  const drawing = await box(layer)
  // Centred in both directions, and whole inside the frame (no cut-off at the right, nothing low).
  expect(await offCentre(layer, frame)).toBeLessThan(1)
  expect(drawing.x).toBeGreaterThanOrEqual(frame.x)
  expect(drawing.x + drawing.width).toBeLessThanOrEqual(frame.x + frame.width)
  expect(drawing.y).toBeGreaterThanOrEqual(frame.y)
  expect(drawing.y + drawing.height).toBeLessThanOrEqual(frame.y + frame.height)

  await dialog.getByRole("button", { name: "Zoom in" }).click()
  await expect(zoom).toHaveText("125%")
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("ArrowUp")
  await dialog.getByRole("button", { name: "Fit to the screen" }).click()
  await expect(zoom).toHaveText("100%")
  await expect.poll(() => offCentre(layer, frame)).toBeLessThan(1)

  await dialog.getByRole("button", { name: "Zoom in" }).click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("0")
  await expect(zoom).toHaveText("100%")
  await expect.poll(() => offCentre(layer, frame)).toBeLessThan(1)
})

test("the zoom buttons and + − keep the view centred", async ({ page }) => {
  const { dialog, viewport, layer, zoom } = await openBig(page)
  const frame = await box(viewport)
  await dialog.getByRole("button", { name: "Zoom in" }).click()
  await expect(zoom).toHaveText("125%")
  // The easing (140 ms) is over once the drawing sits where it is going.
  await expect.poll(() => offCentre(layer, frame)).toBeLessThan(1)
  await page.keyboard.press("+")
  await expect(zoom).toHaveText("156%")
  await expect.poll(() => offCentre(layer, frame)).toBeLessThan(1)
  await page.keyboard.press("-")
  await page.keyboard.press("-")
  await expect(zoom).toHaveText("100%")
  await expect.poll(() => offCentre(layer, frame)).toBeLessThan(1)
  // The ends of the range hold.
  for (let step = 0; step < 12; step++) await page.keyboard.press("+")
  await expect(zoom).toHaveText("400%")
  for (let step = 0; step < 20; step++) await page.keyboard.press("-")
  await expect(zoom).toHaveText("25%")
})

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

test("a drag brings the part that was cut off at 125 % into view", async ({ page }) => {
  const { dialog, viewport, layer, zoom } = await openBig(page)
  for (let step = 0; step < 2; step++) await dialog.getByRole("button", { name: "Zoom in" }).click()
  await expect(zoom).toHaveText("156%")
  await settled(dialog)
  const frame = await box(viewport)
  const last = viewport.locator("g.node", { hasText: "Invoice outbox" }).locator("rect").first()
  expect((await box(layer)).width).toBeGreaterThan(frame.width)
  // At 156 % the right end lies past the frame...
  expect((await box(last)).x + (await box(last)).width).toBeGreaterThan(frame.x + frame.width)
  // ...and one drag to the left brings it in.
  await page.mouse.move(frame.x + frame.width - 100, frame.y + 60)
  await page.mouse.down()
  await page.mouse.move(frame.x + 100, frame.y + 60, { steps: 10 })
  await page.mouse.up()
  const moved = await box(last)
  expect(moved.x + moved.width).toBeLessThanOrEqual(frame.x + frame.width)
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

test("Safari's pinch (gesture events) zooms around the pointer", async ({ page }) => {
  const { viewport, zoom } = await openBig(page)
  const node = viewport.locator("g.node", { hasText: "Invoice outbox" }).locator("rect").first()
  const first = await box(node)
  const pointer = { x: first.x + first.width * 0.25, y: first.y + first.height * 0.5 }
  await page.evaluate(({ x, y }) => {
    const target = document.querySelector('[data-testid="diagram-viewport"]')
    const send = (type: string, scale: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, { scale, clientX: x, clientY: y })
      target?.dispatchEvent(event)
    }
    send("gesturestart", 1)
    send("gesturechange", 1.5)
    send("gesturechange", 2)
  }, pointer)
  await expect(zoom).toHaveText("200%")
  const now = await box(node)
  expect((pointer.x - now.x) / now.width).toBeCloseTo(0.25, 1)
  expect((pointer.y - now.y) / now.height).toBeCloseTo(0.5, 1)
})

test("the arrow keys pan, Shift farther, and Cmd with an arrow is left to the browser", async ({
  page,
}) => {
  const { layer } = await openBig(page)
  const start = await box(layer)
  /** How far the drawing has moved from where it opened, in pixels. */
  const moved = async () => {
    const now = await box(layer)
    return { x: now.x - start.x, y: now.y - start.y }
  }
  // The dialog has the focus when it opens; no click is needed first. The arrow moves the view, so the
  // drawing goes the other way.
  await page.keyboard.press("ArrowRight")
  await expect.poll(async () => (await moved()).x).toBeCloseTo(-48, 0)
  await page.keyboard.press("ArrowDown")
  await expect.poll(async () => (await moved()).y).toBeCloseTo(-48, 0)
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("ArrowUp")
  await expect.poll(async () => (await moved()).x).toBeCloseTo(0, 0)
  await expect.poll(async () => (await moved()).y).toBeCloseTo(0, 0)
  await page.keyboard.press("Shift+ArrowLeft")
  await expect.poll(async () => (await moved()).x).toBeCloseTo(192, 0)
  await page.keyboard.press("Meta+ArrowRight")
  await page.waitForTimeout(250)
  expect((await moved()).x).toBeCloseTo(192, 0)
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

test("Escape still closes the card after the view was moved", async ({ page }) => {
  const { dialog } = await openBig(page)
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
})
