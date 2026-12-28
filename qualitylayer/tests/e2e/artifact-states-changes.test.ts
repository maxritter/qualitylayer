// The actual App on a built binary (App Model artifact-feedback, "States" and "What changed"): a task
// artifact that declares states shows one strip and flips them in place; when a revision lands while
// the page is open (written through the artifact workspace, as an agent's edit is), the changed part
// gets a wash and one chip names it with the revision's line; Undo writes back the page as it was
// before that revision, the chip reads Undone with Redo, and the chosen state survives both reloads.
// An edit straight to the file on disk (no workspace write, so no history entry) undoes the same way.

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
  `<!doctype html><html><head><meta charset="utf-8"><title>Payment</title>${changed ? `<meta name="ql:changed" content="${changed}">` : ""}<style>body{font:16px/1.5 system-ui;margin:0;padding:32px;background:#fff;color:#171717}button{padding:12px}.msg{padding:12px;margin-top:12px;border:1px solid #999}</style></head><body><main id="payment" data-screen-label="Payment"><h1>Payment</h1><button id="pay">${pay}</button><div class="msg" id="st-default" data-ql-state="Default">Ready to pay</div><div class="msg" id="st-declined" data-ql-state="Declined">Card declined</div><div class="msg" id="st-paid" data-ql-state="Paid">Paid · the receipt is on its way</div></main></body></html>`

async function entered(view: Page) {
  for (let attempt = 0; attempt < 450; attempt++) {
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
  "actual App flips declared states and shows what a revision changed, with Undo and Redo",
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

      // States: one strip, the first shown; a tab shows another in place.
      const strip = view.getByRole("tablist", { name: /^States of / })
      await webExpect(strip.getByRole("tab")).toHaveText(["Default", "Declined", "Paid"])
      await webExpect(frame.locator("#st-default")).toBeVisible()
      await webExpect(frame.locator("#st-paid")).toBeHidden()
      await strip.getByRole("tab", { name: "Paid" }).click()
      await webExpect(frame.locator("#st-paid")).toBeVisible()
      await webExpect(frame.locator("#st-default")).toBeHidden()
      await view.keyboard.press("ArrowLeft")
      await webExpect(strip.getByRole("tab", { name: "Declined" })).toHaveAttribute(
        "aria-selected",
        "true",
      )
      await webExpect(frame.locator("#st-declined")).toBeVisible()

      // An agent's edit through the workspace lands while the page is open.
      const base = `/api/tasks/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(FILE)}`
      const source = (await cockpit.json(`${base}/source`)) as { revision?: string }
      expect(source.revision).toBeTruthy()
      // The wash over the change fades by itself: watched from before the edit, however slow the computer.
      const washed = frame.locator("[data-ql-wash]").first().waitFor({ state: "attached" })
      const wrote = await cockpit.json(`${base}/workspace`, {
        method: "POST",
        body: JSON.stringify({
          action: "write",
          html: page("Pay €29", "Pay names the amount"),
          expected: source.revision,
        }),
      })
      expect(wrote.revision).toBeTruthy()
      await webExpect(frame.locator("#pay")).toHaveText("Pay €29", { timeout: 45_000 })
      const chip = view.getByTestId("artifact-change-chip")
      await webExpect(chip).toContainText("1 change", { timeout: 45_000 })
      await webExpect(chip).toContainText("Pay names the amount")
      await washed
      // The chosen state survives the revision.
      await webExpect(strip.getByRole("tab", { name: "Declined" })).toHaveAttribute(
        "aria-selected",
        "true",
      )
      await webExpect(frame.locator("#st-declined")).toBeVisible()

      // Undo restores the previous revision; the chip then offers Redo.
      await chip.getByRole("button", { name: "Undo" }).click()
      await webExpect(frame.locator("#pay")).toHaveText("Pay", { timeout: 45_000 })
      await webExpect(chip).toContainText("Undone", { timeout: 45_000 })
      await chip.getByRole("button", { name: "Redo" }).click()
      await webExpect(frame.locator("#pay")).toHaveText("Pay €29", { timeout: 45_000 })
      await webExpect(chip).toContainText("1 change", { timeout: 45_000 })

      // An agent's edit straight to the file: Undo brings back exactly the page shown before it.
      await Bun.write(join(dir, FILE), page("Pay €29 now"))
      await webExpect(frame.locator("#pay")).toHaveText("Pay €29 now", { timeout: 45_000 })
      await webExpect(chip).toContainText("1 change", { timeout: 45_000 })
      await chip.getByRole("button", { name: "Undo" }).click()
      await webExpect(frame.locator("#pay")).toHaveText("Pay €29", { timeout: 45_000 })
      await webExpect(chip).toContainText("Undone", { timeout: 45_000 })
      expect(await Bun.file(join(dir, FILE)).text()).toBe(page("Pay €29", "Pay names the amount"))

      // Undo back to a version the person typed ends the same way.
      await view.getByTestId("artifact-edit").click()
      const title = frame.locator("h1")
      await webExpect(title).toHaveAttribute("data-ql-text", "")
      await title.click()
      await view.keyboard.press("End")
      await view.keyboard.type(" today")
      await view.keyboard.press("Enter")
      await webExpect.poll(() => Bun.file(join(dir, FILE)).text()).toContain("Payment today</h1>")
      await view.getByTestId("edit-done").click()
      await webExpect(view.getByTestId("artifact-edit")).toBeVisible()
      const typed = await Bun.file(join(dir, FILE)).text()
      await Bun.write(join(dir, FILE), typed.replace("Pay €29", "Pay €30"))
      await webExpect(frame.locator("#pay")).toHaveText("Pay €30", { timeout: 45_000 })
      await webExpect(chip).toContainText("1 change", { timeout: 45_000 })
      await chip.getByRole("button", { name: "Undo" }).click()
      await webExpect(frame.locator("#pay")).toHaveText("Pay €29", { timeout: 45_000 })
      await webExpect(chip).toContainText("Undone", { timeout: 45_000 })
      await webExpect(chip.getByRole("button", { name: "Redo" })).toBeEnabled()
      expect(await Bun.file(join(dir, FILE)).text()).toBe(typed)
      if (process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR)
        await view.screenshot({
          path: join(process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR, "states-changes.png"),
        })
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await cockpit.stop()
      repo.cleanup()
    }
  },
)
