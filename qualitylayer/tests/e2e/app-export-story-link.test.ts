// The App's Export of an artifact and a story's design link, clicked in the built App, and the same two
// by command: one export path and one link record behind both.

import { expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { initDesignArtifact } from "../../src/core/design/store.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { storyDesign } from "../../src/core/product/design-links.ts"
import { initProductWithLibrary } from "../../src/core/product/library.ts"
import { savePrdDocument } from "../../src/core/product/store.ts"
import { splitBlocks } from "../../src/core/share/block.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const FILE = "artifacts/builder-editor.html"
const STORY = {
  id: "S1",
  epicId: "epc_1",
  title: "Pay by invoice",
  summary: "A company pays later.",
  acceptanceCriteria: ["The invoice names the company"],
  screenIds: [],
  ruleRefs: [],
}

async function skipWelcome(page: Page) {
  const skip = page.locator(
    '[data-testid="tour"] button.skip, [data-testid="blocked"] .foot button',
  )
  await page.addLocatorHandler(skip, () => skip.first().click())
}

test.skipIf(!chrome)(
  "Export saves the file the command writes, and a linked design is the one the command shows",
  async () => {
    const repo = await tmpRepo()
    repo.env.QUALITYLAYER_CHROME = chrome as string
    const made = await repo.run(["task", "start", "Checkout page"])
    const slug = String(made.json.task)
    await seedPlanWithArtifact(repo, slug)
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw Error(ref.error.message)
    const product = await initProductWithLibrary(ctx, ref.data, { name: "Shop", brief: "Sells." })
    expect(product.ok).toBe(true)
    const epic = { id: "epc_1", name: "Payment", summary: "", storyIds: ["S1"] }
    await savePrdDocument(repo.repo, { v: 1, fingerprint: "", epics: [epic], stories: [STORY] })
    expect((await initDesignArtifact(repo.repo, "checkout", { title: "Checkout" })).ok).toBe(true)

    const cockpit = await startCockpit(repo)
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(45_000)
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    const open = async (route: string) =>
      page.goto(await pairedUrl(`${cockpit.base}/?token=${cockpit.token}&in=app#${route}`))
    try {
      await skipWelcome(page)
      const task = encodeURIComponent(`${ref.data.id}~${slug}`)
      await open(`/task/${task}/${encodeURIComponent(FILE)}`)
      await webExpect(page.getByTestId("artifact-page")).toBeVisible()
      await page.getByTestId("share-trigger").click()
      await page.getByRole("radio", { name: "File", exact: true }).click()
      for (const [choice, extension] of [
        ["HTML Opens offline", "html"],
        ["PDF Document", "pdf"],
        ["Images PNG per page", "png"],
      ]) {
        await page.getByRole("radio", { name: choice, exact: true }).check()
        const waiting = page.waitForEvent("download")
        await page.locator(".q-export-go").click()
        const saved = join(repo.root, `app.${extension}`)
        await (await waiting).saveAs(saved)
        const out = join(repo.root, `command.${extension}`)
        const args = ["builder-editor", "--task", slug, "--format", String(extension)]
        const run = await repo.run(["artifact", "export", ...args, "--out", out])
        expect(run.code, run.stdout || run.stderr).toBe(0)
        const [app, command] = [Bun.file(saved), Bun.file(out)]
        if (extension === "pdf") expect((await command.text()).startsWith("%PDF")).toBe(true)
        // The App's HTML also carries the data Open shared reads; the page is the same.
        else if (extension === "html")
          expect(splitBlocks(await app.text()).page).toBe(splitBlocks(await command.text()).page)
        else expect(await command.bytes()).toEqual(await app.bytes())
      }

      await open(`/product/${encodeURIComponent(ref.data.id)}/prd/S1`)
      await page.getByRole("button", { name: "Link existing design" }).click()
      const choices = page.locator(".ql-prod-kit-options select")
      await choices.nth(0).selectOption("checkout")
      await choices.nth(1).selectOption({ label: "Home" })
      await page.getByRole("button", { name: "Link design", exact: true }).click()
      await webExpect(page.locator(".ql-prod-screen-chip", { hasText: "Home" })).toBeVisible()
      const linked = await storyDesign(ctx, ref.data, "S1")
      if (!linked.ok) throw Error(linked.error.message)
      expect(linked.data.links.S1).toMatchObject({ artifact: "checkout", label: "Home" })
      expect(errors).toEqual([])
      const proof = process.env.QUALITYLAYER_EXPORT_PROOF_DIR
      if (proof) await page.screenshot({ path: join(proof, "story-linked.png") })
    } catch (cause) {
      const proof = process.env.QUALITYLAYER_EXPORT_PROOF_DIR
      if (proof) await page.screenshot({ path: join(proof, "story-failure.png") })
      throw cause
    } finally {
      await browser.close()
      await cockpit.stop()
      repo.cleanup()
    }
  },
  180_000,
)
