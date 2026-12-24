import { expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const FILE = "artifacts/states-fixture.html"
const page = (pay: string, changed = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Payment</title>${changed ? `<meta name="ql:changed" content="${changed}">` : ""}<style>body{font:16px/1.5 system-ui;margin:0;padding:32px;background:#fff;color:#171717}button{padding:12px}.msg{padding:12px;margin-top:12px;border:1px solid #999}</style></head><body><main id="payment" data-screen-label="Payment"><h1>Payment</h1><input aria-label="Name"><input type="email" aria-label="Email"><input type="tel" aria-label="Phone"><input type="password" aria-label="Secret"><input autocomplete="one-time-code" aria-label="Code"><input autocomplete="off" aria-label="Private"><button id="pay">${pay}</button><script>const extra=document.createElement("button");extra.textContent="Pay";extra.id="script-pay";document.currentScript.after(extra)</script><div class="msg" id="st-default" data-ql-state="Default">Ready to pay</div><div class="msg" id="st-declined" data-ql-state="Declined">Card declined</div><div class="msg" id="st-paid" data-ql-state="Paid">Paid · the receipt is on its way</div></main></body></html>`

/** The App's own picker: opens the field and takes the option. */
async function pick(view: Page, field: string, option: string) {
  await view.getByRole("combobox", { name: field, exact: true }).click()
  await view.getByRole("option", { name: option, exact: true }).click()
}

/** Clicks where a mouse would: the driver misplaces elements of a scaled frame in Chrome 159. */
async function press(view: Page, selector: string) {
  const inside = await view
    .frameLocator(".av-live iframe")
    .locator(selector)
    .evaluate((node) => {
      const box = node.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
  const frame = await view.locator(".av-live iframe").evaluate((node: HTMLIFrameElement) => {
    const box = node.getBoundingClientRect()
    return { x: box.x, y: box.y, scale: box.width / node.offsetWidth }
  })
  await view.mouse.click(frame.x + inside.x * frame.scale, frame.y + inside.y * frame.scale)
}

async function entered(view: Page) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await view.locator('[data-testid="tour"] button.skip').isVisible())
      await view.locator('[data-testid="tour"] button.skip').click()
    if (await view.locator('[data-testid="blocked"] .foot button').isVisible())
      await view.locator('[data-testid="blocked"] .foot button').click()
    if (await view.locator('[data-testid="artifact-page"]').isVisible()) return
    await view.waitForTimeout(100)
  }
  throw new Error("The actual App artifact viewer did not open")
}

test.skipIf(!chrome)(
  "Screen map opens a linked view and creates an independent draft in the real viewer",
  async () => {
    const repo = await tmpRepo()
    repo.env.QUALITYLAYER_CHROME = chrome as string
    const made = await repo.run(["task", "start", "States and change marks browser proof"])
    expect(made.code).toBe(0)
    const dir = await seedPlanWithArtifact(repo, String(made.json.task))
    await Bun.write(join(dir, FILE), page("Pay"))
    const cockpit = await startCockpit(repo)
    const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string }[]
    const id = tasks[0]?.id as string
    expect(id).toBeTruthy()
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    const view = await (
      await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    ).newPage()
    const errors: string[] = []
    view.on("pageerror", (error) => errors.push(error.message))
    try {
      await view.goto(
        await pairedUrl(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${encodeURIComponent(FILE)}`,
        ),
      )
      await entered(view)
      const frame = view.frameLocator('[data-testid="artifact-page"] iframe.dg-frame')
      await webExpect(frame.locator("#pay")).toHaveText("Pay")

      const button = (name: string) => view.getByRole("button", { name, exact: true }).first()
      await webExpect(button("Screen map")).toHaveCount(0)
      await view.getByRole("radio", { name: /^Variations/ }).click({ timeout: 45_000 })
      const live = view.frameLocator(".av-live iframe")
      // A click before the page inside listens selects nothing; a person clicks again.
      await webExpect(async () => {
        await press(view, "#pay")
        await webExpect(view.getByLabel("Selected text")).toHaveValue("Pay", { timeout: 1000 })
      }).toPass({ timeout: 45_000 })
      await press(view, "#script-pay")
      await webExpect(view.getByLabel("Selected text")).toHaveCount(0)
      await webExpect(
        view.getByRole("alert").filter({ hasText: "Choose the exact element" }),
      ).toBeVisible()
      await button("Dismiss error").click()
      await button("Preview").click()
      await view
        .frameLocator(".av-live iframe")
        .getByLabel("Name", { exact: true })
        .fill("My unsent text")
      await button("Screen map").click()
      await button("Preview").click()
      await webExpect(
        view.frameLocator(".av-live iframe").getByLabel("Name", { exact: true }),
      ).toHaveValue("My unsent text")
      await button("Screen map").click({ timeout: 45_000 })
      await webExpect(view.getByRole("heading", { name: "Screen map" })).toBeVisible()
      await webExpect(view.locator(".av-map .av-picture img").first()).toBeVisible({
        timeout: 45_000,
      })
      if (process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR)
        await view.screenshot({
          path: join(process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR, "map-production.png"),
        })
      await webExpect(view.locator(".av-map .av-picture img").first()).toHaveCSS(
        "object-fit",
        "scale-down",
      )
      await button("Open Paid").click()
      await webExpect(view.frameLocator(".av-live iframe").locator("#st-paid")).toBeVisible()
      await button("Back to map").click()
      await button("Add Paid to canvas").click()
      await webExpect(view.locator(".av-scene")).toHaveCount(2)
      for (const width of [1440, 1024]) {
        await view.setViewportSize({ width, height: 900 })
        await view.emulateMedia({ colorScheme: width === 1024 ? "dark" : "light" })
        await button("Preview").click()
        const field = (name: string) => live.getByLabel(name, { exact: true })
        const enteredValues = {
          Name: `Second ${width}`,
          Email: `test-${width}@example.invalid`,
          Phone: `+1555${width}`,
        }
        const excluded = ["Secret", "Code", "Private"]
        for (const [label, value] of Object.entries(enteredValues)) await field(label).fill(value)
        for (const label of excluded) await field(label).fill("never restore")
        await button("Side by side").click()
        await view.locator(".av-grip").first().click()
        await button("Preview").click()
        await webExpect(field("Name")).toHaveValue("My unsent text")
        for (const label of ["Email", "Phone", ...excluded])
          await webExpect(field(label)).toHaveValue("")
        await button("Side by side").click()
        await view.locator(".av-grip").last().click()
        await button("Preview").click()
        for (const [label, value] of Object.entries(enteredValues))
          await webExpect(field(label)).toHaveValue(value)
        for (const label of excluded) await webExpect(field(label)).toHaveValue("")
        await button("Side by side").click()
      }
      await view.setViewportSize({ width: 1440, height: 1000 })
      await button("Create variation").click()
      await webExpect(view.locator(".av-scene")).toHaveCount(3)
      await view
        .locator(".av-inspector")
        .getByRole("button", { name: "Paid · the receipt is on its way" })
        .click()
      await view.getByLabel("Selected text").fill("Your receipt is ready")
      await button("Apply text").click()
      await webExpect(view.locator(".av-inspector")).toContainText("Your receipt is ready")
      expect(await Bun.file(join(dir, FILE)).text()).toBe(page("Pay"))
      await button("Undo edit").click()
      await webExpect(view.locator(".av-inspector")).toContainText(
        "Paid · the receipt is on its way",
      )
      await button("Redo edit").click()
      await webExpect(view.locator(".av-inspector")).toContainText("Your receipt is ready")
      await view.getByRole("radio", { name: "Center", exact: true }).click()
      await webExpect(view.frameLocator(".av-live iframe").locator("#st-paid")).toHaveCSS(
        "text-align",
        "center",
      )
      await pick(view, "Prototype link", "Payment · Default")
      await webExpect(
        view.getByRole("button", { name: "Go to Payment", exact: true }),
      ).toBeVisible()
      const integration = "**/api/makekit-availability"
      for (const installed of [false, true]) {
        await view.route(integration, (route) => route.fulfill({ json: { ok: true, installed } }))
        await view.reload()
        await entered(view)
        await view.getByRole("radio", { name: /^Variations/ }).click()
        await view.locator(".av-grip").last().click()
        await webExpect(button("Product context")).toHaveCount(installed ? 1 : 0)
        await button("Preview").click()
        // A click before the fresh frame listens is lost; a person clicks again.
        const live = view.frameLocator(".av-live iframe")
        await webExpect(async () => {
          await live.locator("#st-paid").click({ timeout: 2000 })
          await webExpect(live.locator("#st-default")).toBeVisible({ timeout: 2000 })
        }).toPass({ timeout: 45_000 })
        await button("Side by side").click()
        await view.locator(".av-grip").last().click()
        await view.unroute(integration)
      }
      await button("Use in Plan").click()
      await webExpect(button("Copy reference")).toBeVisible({ timeout: 45_000 })
      const { readdir } = await import("node:fs/promises")
      const frozen = (await readdir(join(dir, "artifacts"))).filter((n) =>
        n.startsWith("selection-"),
      )
      expect(frozen.length).toBe(1)
      const content = await Bun.file(join(dir, "artifacts", frozen[0] ?? "")).text()
      expect(content).toContain("ql:selection")
      expect(content).toContain("kitRevision")
      expect(content).toContain("prototype")
      expect(content).toContain("bundle")
      expect(content).not.toContain("script-pay")
      expect(content).toContain("data:image/png;base64,")
      expect(content).not.toContain("Ready to pay")
      expect(content).not.toContain("<script")
      await view.reload()
      await entered(view)
      await view.getByRole("radio", { name: /^Variations/ }).click()
      await webExpect(view.locator(".av-scene")).toHaveCount(3)
      await view.locator(".av-grip").last().click()
      await view
        .locator(".av-inspector")
        .getByRole("button", { name: "Your receipt is ready" })
        .click()
      await webExpect(view.getByRole("combobox", { name: "Prototype link" })).toContainText(
        "Payment",
      )
      const variation = view.frameLocator(".av-live iframe").locator("#st-paid")
      await button("Undo").click()
      await webExpect(view.getByRole("combobox", { name: "Prototype link" })).toContainText(
        "No link",
      )
      await button("Undo").click()
      await webExpect(variation).not.toHaveCSS("text-align", "center")
      await button("Undo").click()
      await webExpect(variation).toContainText("Paid · the receipt is on its way")
      await button("Undo").click()
      await webExpect(view.locator(".av-scene")).toHaveCount(2)
      for (const _ of ["view", "text"]) await button("Redo").click()
      await webExpect(view.locator(".av-scene")).toHaveCount(3)
      await webExpect(view.locator(".av-scene img")).toHaveCount(2, { timeout: 45_000 })
      if (process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR)
        await view.screenshot({
          path: join(process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR, "canvas.png"),
        })
      const grip = view.locator(".av-grip").last()
      await grip.click()
      await grip.press("Alt+ArrowRight")
      await view.getByText("Size, name and theme").click()
      await webExpect(view.getByLabel("Width", { exact: true })).toHaveValue("1288")
      await view.getByLabel("Group", { exact: true }).fill("Checkout")
      await view.getByLabel("Group", { exact: true }).press("Tab")
      await webExpect(grip).toContainText("Checkout")
      await view
        .locator(".av-grip")
        .first()
        .click({ modifiers: ["Shift"] })
      await button("Align top").click()
      await webExpect(view.locator(".av-scene[data-selected=true]")).toHaveCount(2)
      await view.locator(".av-inspector summary").filter({ hasText: "Layers" }).click()
      await button("Bring to front").click()
      await webExpect(grip).toContainText("Payment")
      await button("Add note").click()
      await view.getByLabel("Note", { exact: true }).fill("Check this label")
      await view.getByLabel("Note", { exact: true }).press("Enter")
      await webExpect(view.locator(".av-note")).toHaveText("Check this label")
      await view.reload()
      await entered(view)
      await view.getByRole("radio", { name: /^Variations/ }).click()
      await webExpect(view.locator(".av-note")).toHaveText("Check this label")
      await webExpect(view.locator(".av-grip").filter({ hasText: "Checkout" })).toHaveCount(1)
      await button("Remove view").click()
      await webExpect(view.locator(".av-scene")).toHaveCount(3)
      await button("Screen map").click()
      await webExpect(view.locator(".av-card").filter({ hasText: "Variation" })).toHaveCount(1)
      await button("Pause previews").click()
      await webExpect(view.locator(".av-map .av-picture").first()).toHaveText("Paused")
      await button("Resume previews").click()
      await button("Refresh").click()
      await webExpect(view.locator(".av-map .av-picture img").first()).toBeVisible({
        timeout: 45_000,
      })
      await button("Side by side").click()
      const handles = view.locator(".av-grip")
      await handles.first().click()
      await handles.last().click({ modifiers: ["Shift"] })
      await webExpect(view.locator(".av-scene[data-selected=true]")).toHaveCount(2)
      await button("Ask for a change").click()
      const chips = view.getByRole("group", { name: "Canvas targets and references" })
      await webExpect(chips.getByRole("button")).toHaveCount(1)
      await chips.getByRole("button").click()
      await webExpect(chips).toHaveCount(0)
      await webExpect(view.locator(".av-scene[data-selected=true]")).toHaveCount(2)
      await view.keyboard.press("Escape")
      await button("Include in request").click()
      await handles.first().click()
      await button("Ask for a change").click()
      await webExpect(chips.getByRole("button")).toHaveCount(2)
      await chips.getByRole("button").first().click()
      await webExpect(chips.getByRole("button")).toHaveCount(1)
      await view.keyboard.press("Escape")
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      // The App draws thumbnails in a browser of its own: it ends with the App, not after it.
      await cockpit.kill()
      repo.cleanup()
    }
  },
)
