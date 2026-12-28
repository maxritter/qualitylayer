// The real App against the real server, where a person meets it: Edit on a Library artifact keeps every
// text they change, and names, settings and buttons stay inside the room they have.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdir, realpath } from "node:fs/promises"
import { join } from "node:path"
import type { Browser, Page } from "@playwright/test"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { artifactTools } from "../helpers/artifactView.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const browserTest = test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")
const LONG = "a-repository-with-a-name-that-is-much-longer-than-any-button-or-field-can-show-it"

let repo: TmpRepo
let server: Cockpit
let browser: Browser
let page: Page
let project = ""
let folder = ""

async function register(root: string) {
  const ctx = realCtx({ env: repo.env, cwd: root })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  await registerProject(ctx, ref.data)
  return ref.data.id
}

async function artifact(name: string, title: string, body: string) {
  const at = join(folder, ".qualitylayer/artifacts", name)
  await mkdir(at, { recursive: true })
  const facts = { v: 1, title, purpose: "Look", entry: "index.html" }
  await Bun.write(join(at, "artifact.json"), JSON.stringify(facts))
  await Bun.write(
    join(at, "index.html"),
    `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main>${body}</main></body></html>\n`,
  )
}

beforeAll(async () => {
  if (chrome === null) return
  await ensureBuilt()
  repo = await tmpRepo()
  folder = await realpath(repo.repo)
  await artifact("checkout", "Checkout page", "<h1>Checkout</h1><p>Pay by card.</p>")
  await artifact("header", "Header test", "<h1>Header</h1><p>Text.</p>")
  project = await register(folder)
  // With a task Home is itself and not the first visit.
  expect((await repo.run(["task", "start", "Add a version flag"])).code).toBe(0)
  const long = join(repo.root, LONG)
  await mkdir(long)
  await repo.git(["init", "-q"], long)
  const who = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
  await repo.git([...who, "commit", "-q", "--allow-empty", "-m", "start"], long)
  await register(long)
  server = await startCockpit(repo)
  browser = await chromium.launch({ executablePath: chrome, headless: true })
}, 180_000)
beforeEach(async () => {
  if (chrome === null) return
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const skip = page.locator(
    '[data-testid="tour"] button.skip, [data-testid="blocked"] .foot button',
  )
  await page.addLocatorHandler(skip, () => skip.first().click())
  await page.goto(await pairedUrl(`${server.base}/?token=${server.token}&in=app#/artifacts`))
})
afterEach(() => page?.close())
afterAll(async () => {
  await browser?.close()
  await server?.stop()
  await repo?.cleanup()
})

const go = (hash: string) => page.goto(`${server.base}/?in=app${hash}`)
const artifactHash = (name: string) =>
  `#/artifact/${encodeURIComponent(project)}/${encodeURIComponent(`.qualitylayer/artifacts/${name}/index.html`)}`

/**
 * Behind the words of a line, so the cursor stands at their end, and high in it: the page is drawn a
 * little smaller, which the middle of a short line does not allow for.
 */
const BEHIND = { position: { x: 700, y: 4 } }

browserTest(
  "Edit chosen before the page is there waits for it; one text after another is kept",
  async () => {
    // The page itself comes last: Edit is offered, and chosen, while it is still read.
    let open = () => {}
    const chosen = new Promise<void>((resolve) => {
      open = resolve
    })
    await page.route(/\/artifacts\/[^/]*checkout[^/]*index\.html$/, async (route) => {
      await chosen
      await route.continue()
    })
    await go(artifactHash("checkout"))
    const frame = page.getByTestId("artifact-page-frame").contentFrame()
    await page.getByTestId("artifact-edit").click()
    await webExpect(page.getByTestId("edit-done")).toBeVisible()
    await webExpect(frame.locator("h1")).toHaveCount(0)
    open()
    await webExpect(frame.locator("h1")).toHaveAttribute("data-ql-text", "")
    await frame.locator("h1").click()
    await page.keyboard.press("End")
    await page.keyboard.type(" now")
    await frame.locator("p").click(BEHIND)
    await page.keyboard.press("End")
    await page.keyboard.type(" Or ask us for an invoice, we send one the same day.", { delay: 40 })
    await page.keyboard.press("Enter")
    await webExpect(page.getByTestId("edit-count")).toHaveText("2 edits")
    const file = Bun.file(join(folder, ".qualitylayer/artifacts/checkout/index.html"))
    await webExpect
      .poll(() => file.text())
      .toContain(
        "<h1>Checkout now</h1><p>Pay by card. Or ask us for an invoice, we send one the same day.</p>",
      )
    // Back from the variations, the page still says it.
    await artifactTools(page).click()
    await page.getByRole("menuitem", { name: "Try a variation" }).click()
    // The variations show the page too, as their first view: what stands beside it tells the two apart.
    const beside = page.getByRole("heading", { name: "Try another version" })
    await webExpect(beside).toBeVisible()
    await webExpect(frame.locator("h1")).toHaveText("Checkout now")
    await page.getByRole("radio", { name: "Page", exact: true }).click()
    await webExpect(beside).toHaveCount(0)
    await webExpect(frame.locator("h1")).toHaveText("Checkout now")
    await page.getByTestId("edit-done").click()
    await webExpect(page.getByTestId("artifact-edit")).toBeVisible()
    await webExpect(frame.locator("h1")).toHaveText("Checkout now")
  },
)

browserTest(
  "the page loaded again in the middle of Edit: Cancel names the edit and takes it back",
  async () => {
    await artifact("again", "Loaded again", "<h1>Again</h1><p>Pay by card.</p>")
    const file = Bun.file(join(folder, ".qualitylayer/artifacts/again/index.html"))
    const before = await file.text()
    await go(artifactHash("again"))
    const frame = page.getByTestId("artifact-page-frame").contentFrame()
    await page.getByTestId("artifact-edit").click()
    await webExpect(frame.locator("p")).toHaveAttribute("data-ql-text", "")
    await frame.locator("p").click(BEHIND)
    await page.keyboard.press("End")
    await page.keyboard.type(" Or by invoice.")
    await page.keyboard.press("Enter")
    await webExpect(page.getByTestId("edit-count")).toHaveText("1 edit")
    await page.reload()
    await page.getByTestId("artifact-edit").click()
    await webExpect(page.getByTestId("edit-count")).toHaveText("1 edit")
    await page.getByRole("button", { name: "Cancel", exact: true }).click()
    await webExpect(page.getByText("Discard 1 edit?")).toBeVisible()
    await page.getByRole("button", { name: "Discard", exact: true }).click()
    await webExpect(page.getByTestId("artifact-edit")).toBeVisible()
    await webExpect(frame.locator("p")).toHaveText("Pay by card.")
    expect(await file.text()).toBe(before)
  },
)

browserTest("done in one window, cancelled in another: the finished text stays", async () => {
  await artifact("windows", "Two windows", "<h1>Two</h1><p>Pay by card.</p>")
  const file = Bun.file(join(folder, ".qualitylayer/artifacts/windows/index.html"))
  const type = async (at: Page, on: string, words: string) => {
    const text = at.getByTestId("artifact-page-frame").contentFrame().locator(on)
    await webExpect(text).toHaveAttribute("data-ql-text", "")
    await text.click(BEHIND)
    await at.keyboard.press("End")
    await at.keyboard.type(words)
    // The other window's edit is counted already: only the answer says that this one is in.
    const saved = at.waitForResponse(
      (answer) => answer.request().method() === "POST" && answer.url().endsWith("/edit"),
    )
    await at.keyboard.press("Enter")
    await saved
    await webExpect(at.getByTestId("edit-count")).toHaveText("1 edit")
  }
  await go(artifactHash("windows"))
  await page.getByTestId("artifact-edit").click()
  await type(page, "p", " Or by invoice.")
  const other = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  try {
    await other.goto(await pairedUrl(`${server.base}/?token=${server.token}&in=app#/artifacts`))
    await other.goto(page.url())
    await other.getByTestId("artifact-edit").click()
    await webExpect(other.getByTestId("edit-count")).toHaveText("1 edit")
    await page.getByRole("button", { name: "Done", exact: true }).click()
    await webExpect(page.getByTestId("artifact-edit")).toBeVisible()
    const finished = await file.text()
    expect(finished).toContain("Or by invoice.")
    await type(other, "h1", " windows")
    await other.getByRole("button", { name: "Cancel", exact: true }).click()
    await webExpect(other.getByText("Discard 1 edit?")).toBeVisible()
    await other.getByRole("button", { name: "Discard", exact: true }).click()
    await webExpect(other.getByTestId("artifact-edit")).toBeVisible()
    await webExpect.poll(() => file.text()).toBe(finished)
  } finally {
    await other.close()
  }
})
