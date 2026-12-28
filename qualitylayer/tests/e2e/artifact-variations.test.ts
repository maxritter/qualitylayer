// Variations from start to end in the real App: the empty place beside the page offers the first one,
// Feedback can send a change there, and "Use this version" makes a variation the page, with Undo.

import { expect, test } from "bun:test"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { artifactTools, commentHere, startEdit } from "../helpers/artifactView.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const FILE = "artifacts/checkout.html"
const PROOF = process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR

const BASE = `:root{color-scheme:light dark;--bg:light-dark(#fff,#16181d);--soft:light-dark(#f5f6f8,#1e2128);--line:light-dark(#dfe2e8,#333842);--ink:light-dark(#171a21,#eceef2);--dim:light-dark(#5d6472,#9aa1ae);--go:light-dark(#2459c9,#7fb0ff);--on:light-dark(#fff,#10131a)}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui}main{max-width:1040px;margin:0 auto;padding:44px 40px}h1{margin:0 0 24px;font-size:32px}h2{margin:0 0 12px;font-size:18px}label{display:block;margin-bottom:14px;color:var(--dim);font-size:14px}input{display:block;width:100%;margin-top:6px;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:inherit}button{padding:13px 20px;border:0;border-radius:8px;background:var(--go);color:var(--on);font:600 16px system-ui}.card{padding:24px;border:1px solid var(--line);border-radius:12px;background:var(--soft)}.row{display:flex;justify-content:space-between;padding:8px 0}`
const ORDER = `<div class="row"><span>Team plan, 5 seats</span><span>€145.00</span></div><div class="row"><span>VAT 19%</span><span>€27.55</span></div><div class="row"><b>Total</b><b>€172.55</b></div>`
const FIELDS = `<label>Card number<input value="4242 4242 4242 4242"></label><label>Name on card<input value="Sam Rivera"></label><label>Company<input value="Acme GmbH"></label><label>VAT number<input value="DE123456789"></label>`
const document = (style: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Checkout</title><style>${BASE}${style}</style></head><body><main id="checkout" data-screen-label="Checkout">${body}</main></body></html>`
const ORIGINAL = document(
  "form{max-width:520px}",
  `<h1>Payment</h1><form>${FIELDS}<button id="pay" type="button">Pay</button></form>`,
)
const TWO_COLUMNS = document(
  "main{display:grid;grid-template-columns:1.2fr 1fr;gap:32px}h1{grid-column:1/-1;margin:0}#pay{width:100%;margin-top:16px}",
  `<h1>Payment</h1><form>${FIELDS}</form><aside class="card"><h2>Your order</h2>${ORDER}<button id="pay" type="button">Pay €172.55</button></aside>`,
)

async function shot(view: Page, name: string) {
  if (!PROOF) return
  mkdirSync(PROOF, { recursive: true })
  await view.waitForTimeout(600)
  await view.screenshot({ path: join(PROOF, `${name}.png`) })
}

async function entered(view: Page) {
  const skip = view.locator(
    '[data-testid="tour"] button.skip, [data-testid="blocked"] .foot button',
  )
  await view.addLocatorHandler(skip, () => skip.first().click())
  await webExpect(view.getByTestId("artifact-page")).toBeVisible({ timeout: 45_000 })
}

for (const theme of ["light", "dark"] as const)
  test.skipIf(!chrome)(
    `a page gets a variation, which then becomes the page, and Undo brings it back (${theme})`,
    async () => {
      const repo = await tmpRepo()
      repo.env.QUALITYLAYER_CHROME = chrome as string
      const made = await repo.run(["task", "start", "Checkout page"])
      expect(made.code).toBe(0)
      const dir = await seedPlanWithArtifact(repo, String(made.json.task))
      const source = join(dir, FILE)
      await Bun.write(source, ORIGINAL)
      const cockpit = await startCockpit(repo)
      const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string }[]
      const id = tasks[0]?.id as string
      const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
      const view = await (
        await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme })
      ).newPage()
      const errors: string[] = []
      view.on("pageerror", (error) => errors.push(error.message))
      const button = (name: string) => view.getByRole("button", { name, exact: true }).first()
      const views = view.getByRole("radiogroup", { name: "Artifact view" })
      const to = (name: RegExp) => views.getByRole("radio", { name }).click()
      const frame = view.frameLocator('[data-testid="artifact-page"] iframe.dg-frame')
      const operate = (operation: Record<string, unknown>) =>
        view.evaluate(
          async ([task, file, op]) => {
            const url = `/api/tasks/${encodeURIComponent(task)}/artifacts/${encodeURIComponent(file)}/canvas`
            const answer = await fetch(url, {
              ...(op.kind
                ? {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(op),
                  }
                : {}),
            })
            return await answer.json()
          },
          [id, FILE, operation] as const,
        )
      try {
        await view.goto(
          await pairedUrl(
            `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${encodeURIComponent(FILE)}`,
          ),
        )
        await entered(view)
        await webExpect(frame.locator("#pay")).toHaveText("Pay")
        // The switch comes with the first variation.
        await webExpect(views).toHaveCount(0)
        // Two rows hold the task, its steps and the artifact's tools.
        const main = await view.locator("main.ir-artifact-workspace").boundingBox()
        expect(main?.y ?? 999).toBeLessThanOrEqual(100)
        await shot(view, `${theme}-1-page`)

        // A comment says where the change goes, and starts with the page.
        await startEdit(view)
        await frame.locator("#pay").click()
        await commentHere(view)
        const where = view.getByRole("radiogroup", { name: "Where the change goes" })
        await webExpect(where.getByRole("radio", { name: "Change this page" })).toBeChecked()
        await where.getByRole("radio", { name: "Try as a variation" }).click()
        await shot(view, `${theme}-2-feedback`)
        await view.keyboard.press("Escape")
        await button("Cancel").click()

        // The empty place beside the page says what this view is for.
        await artifactTools(view).click()
        await view.getByRole("menuitem", { name: "Try a variation" }).click()
        await webExpect(view.getByRole("heading", { name: "Try another version" })).toBeVisible()
        await shot(view, `${theme}-3-first`)
        await button("Copy and edit it myself").click()
        await webExpect(view.locator(".av-scene")).toHaveCount(2)
        await webExpect(view.locator(".av-slot")).toHaveCount(0)
        await webExpect(views.getByRole("radio", { name: "Variations 1" })).toBeChecked()

        // The agent edits the variation's own file and takes it in.
        const canvas = await operate({})
        const variation = canvas.variations[0] as { id: string; revision: string }
        const copy = join(dir, "artifacts", ".ql-variations", `${variation.id}.html`)
        await Bun.write(copy, TWO_COLUMNS)
        const own = canvas.frames.find((f: { source: string }) => f.source === variation.id)
        const saved = await operate({
          kind: "save",
          frame: own.id,
          expected: canvas.revision,
          sourceRevision: variation.revision,
        })
        expect(saved.error ?? null).toBeNull()
        await to(/^Page/)
        await to(/^Variations/)
        await webExpect(view.frameLocator(".av-live iframe").locator("#pay")).toHaveText(
          "Pay €172.55",
        )
        await webExpect(view.locator(".av-scene .av-picture img").first()).toBeVisible({
          timeout: 45_000,
        })
        await shot(view, `${theme}-4-compare`)

        // The person picks it: it is the page now, and Undo brings the page back.
        await button("Use this version").click()
        await webExpect(views.getByRole("radio", { name: "Page" })).toBeChecked()
        await webExpect(frame.locator("#pay")).toHaveText("Pay €172.55")
        expect(await Bun.file(source).text()).toContain("Your order")
        await shot(view, `${theme}-5-chosen`)
        const chip = view.getByTestId("artifact-change-chip")
        await chip.getByRole("button", { name: "Undo" }).click()
        await webExpect(frame.locator("#pay")).toHaveText("Pay")
        expect(await Bun.file(source).text()).toBe(ORIGINAL)
        expect(errors).toEqual([])
      } finally {
        await browser.close()
        await cockpit.kill()
        repo.cleanup()
      }
    },
  )
