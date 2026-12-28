import { resolve } from "node:path"
import type { Page } from "@playwright/test"
import { openFact } from "../helpers/task-facts.ts"
import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin } from "./task-helpers.ts"

test("the actual Verify review screen keeps its name, switch and Open in card in the row in a 700px panel", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-light", "this check sets its own width and themes")
  await page.setViewportSize({ width: 1440, height: 1000 })
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await page.goto("/app-demo/?moment=verify#/task/demo")
    await expect
      .poll(() => page.locator("html").evaluate((node) => node.classList.contains("dark")))
      .toBe(theme === "dark")
    const review = page.locator('[data-testid="step-page"][data-step="verify"]')
    await expect(review.getByRole("heading", { name: "Verify", exact: true })).toBeVisible()
    // The second theme keeps the page, and with it the opened fact.
    const screens = page.getByTestId("fact-panel")
    if (!(await screens.isVisible())) await openFact(page, "stop-screens")
    await expect(screens).toBeVisible()
    await screens.evaluate((node) => {
      node.style.width = "700px"
      node.style.maxWidth = "700px"
    })
    const bar = screens.locator(".gal-fig-head").first()
    await expect(bar).toBeVisible()
    // The row for both pictures: the name on one line, every
    // control inside the row, nothing scrolling sideways.
    const layoutOf = () =>
      bar.evaluate((node) => {
        // Several screens are tabs, and the shown one's tab is its name.
        const name =
          node.querySelector(".gal-tab-label") ??
          node
            .closest('[data-testid="gallery-tabs"]')
            ?.querySelector('[role="tab"][aria-selected="true"] .gal-tab-label')
        if (!name) throw new Error("The screen's row has no name")
        const text = document.createRange()
        text.selectNodeContents(name)
        const frame = node.getBoundingClientRect()
        return {
          nameLines: new Set([...text.getClientRects()].map((box) => Math.round(box.top))).size,
          controlsInside: [...node.querySelectorAll("button, [role=radio]")].every((control) => {
            const box = control.getBoundingClientRect()
            return box.width > 0 && box.left >= frame.left && box.right <= frame.right + 1
          }),
          overflow: node.scrollWidth > node.clientWidth + 1,
        }
      })
    const fits = { nameLines: 1, controlsInside: true, overflow: false }
    const panel = screens.getByTestId("screen-compare")
    // What was built shows first; a side chosen on the first pass is kept, so the dark pass chooses After.
    const after = screens.getByRole("radio", { name: "After" })
    if (theme === "dark") await after.click()
    await expect(after).toBeChecked()
    await expect(panel.getByRole("img", { name: /^Built / }).first()).toBeVisible()
    expect(await layoutOf()).toEqual(fits)
    await bar.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`review-screen-built-${theme}.png`) })
    await screens.getByRole("radio", { name: "Before" }).click()
    await expect(panel.getByTestId("artifact-preview")).toBeVisible()
    const open = bar.getByRole("button", { name: /in card$/ })
    await expect(open).toBeEnabled()
    expect(await layoutOf()).toEqual(fits)
    await page.screenshot({ path: info.outputPath(`review-screen-designed-${theme}.png`) })
    await open.click()
    // The first Escape closes the card alone: the screens it came from stay open.
    const card = page.getByTestId("artifact-preview-overlay")
    await expect(card).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(card).toHaveCount(0)
    await expect(screens).toBeVisible()
  }
})

async function illustrativeStill(page: Page, title: string) {
  return page.evaluate((title) => {
    const canvas = document.createElement("canvas")
    canvas.width = 840
    canvas.height = 300
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("Canvas is unavailable")
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, 840, 300)
    ctx.fillStyle = "#171717"
    ctx.font = "32px system-ui"
    ctx.fillText(title, 32, 56)
    ctx.font = "20px system-ui"
    ctx.fillText("Default start                     In my own agent", 32, 120)
    ctx.fillText("Notifications                    When a person can act", 32, 172)
    ctx.fillStyle = "#2076c5"
    ctx.fillRect(32, 220, 96, 44)
    ctx.fillStyle = "#ffffff"
    ctx.fillText("Save", 54, 249)
    return canvas.toDataURL("image/png")
  }, title)
}

test("screen pairs keep captured, stale, unavailable and omitted outcomes on desktop and phone", async ({
  page,
  browserName,
}, info) => {
  await page.goto("/app-demo/")
  await expect(page.getByTestId("home")).toBeVisible()
  const image = await illustrativeStill(page, "Settings · Workflow")
  const home = await illustrativeStill(page, "Home · Needs you")
  // Mount the production comparison with illustrative data in the source browser lane.
  const entry = await (await page.request.get("/qualitylayer-cockpit-demo.tsx")).text()
  const react = entry.match(/from\s*["']([^"']*\/react\.js[^"']*)["']/)?.[1]
  const dom = entry.match(/from\s*["']([^"']*react-dom_client[^"']*)["']/)?.[1]
  if (!react || !dom) throw new Error("The source demo did not expose its React module URLs")
  const source = `/@fs/${resolve(import.meta.dirname, "../../src/ui/timeline/Walkthrough.tsx")}`
  await page.evaluate(
    async ({ react, dom, source, image, home }) => {
      const React = (await import(/* @vite-ignore */ react)).default
      const domModule = await import(/* @vite-ignore */ dom)
      const createRoot = domModule.createRoot ?? domModule.default.createRoot
      const { Screens } = await import(/* @vite-ignore */ source)
      const screens = [
        {
          key: "settings-workflow",
          width: 840,
          height: 720,
          theme: "light",
          outcome: "captured",
          stale: false,
          image,
          built: image,
          verdict: "The field order matches the wireframe.",
        },
        {
          key: "home-attention",
          width: 1280,
          theme: "dark",
          outcome: "captured",
          stale: true,
          image: home,
          built: home,
          verdict: "The artifact changed after capture; compare again after the fix.",
        },
        {
          key: "run-dock",
          width: 420,
          theme: "light",
          outcome: "unavailable: needs a running agent",
          stale: false,
          artifact: {
            kind: "wireframe",
            source:
              'name: run-dock\nsurface: desktop\n\n<div class="screen"><h1>Agent window</h1><div class="bar">Claude Code · working</div><div class="box">The agent’s terminal</div><div class="row"><span class="pill">Watching</span><span class="pill on">Typing here</span></div><button>Stop</button></div>',
          },
          built: image,
          verdict: "No visual comparison recorded.",
        },
        {
          key: "large-screen",
          width: 1280,
          theme: "light",
          outcome: "omitted: size",
          stale: false,
          verdict: "The pair exceeds the share budget.",
        },
      ]
      const host = document.createElement("main")
      host.style.cssText = "max-width:1100px;margin:24px auto;padding:16px"
      host.className = "wt"
      host.setAttribute("aria-label", "Screen comparisons")
      document.body.replaceChildren(host)
      createRoot(host).render(React.createElement(Screens, { screens }))
    },
    { react, dom, source, image, home },
  )
  const pairs = page.getByTestId("screen-pair")
  // One open picture per surface; the size and theme matrix is folded under them until opened.
  await expect(page.getByTestId("screen-shot")).toHaveCount(4)
  await expect(pairs).toHaveCount(0)
  await page.getByTestId("screen-matrix").locator(":scope > summary").click()
  await expect(pairs).toHaveCount(4)
  await expect(page.getByTestId("wireframe")).toBeVisible()
  // The stale surface says so under its picture and in its pair.
  await expect(page.getByText("stale · the artifact or build changed after capture")).toHaveCount(2)
  await expect(page.getByRole("img", { name: "Built run-dock" })).toHaveCount(0)
  await expect(page.getByRole("img", { name: "Built large-screen" })).toHaveCount(0)
  const open = page.getByRole("button", { name: "Open Built settings-workflow full size" })
  await open.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog", { name: "Built settings-workflow" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await geometry(page)
  // Axe itself needs 50 seconds for these pictures in WebKit, the page answers at once.
  if (browserName !== "webkit") await accessibleWithin(page, "main")
  if (info.project.name === "desktop-light") {
    for (const width of [1360, 760]) {
      await page.setViewportSize({ width, height: 1000 })
      await geometry(page)
      await page.getByTestId("wireframe").scrollIntoViewIfNeeded()
      await expect(
        page
          .frameLocator('iframe[title="run-dock"]')
          .getByRole("heading", { name: "Agent window" }),
      ).toBeVisible()
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
      await page.screenshot({
        path: resolve(
          import.meta.dirname,
          `../../../docs/plans/2026-10-14-agent-native-pattern-adoption/evidence/slice-7-${width}.png`,
        ),
        fullPage: true,
      })
    }
  }
})
