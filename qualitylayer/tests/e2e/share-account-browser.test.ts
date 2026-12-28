// Settings › Sharing and the Share card with the person's own ShipStatic key, in the real App against
// the real server and a stand-in that answers as ShipStatic does: the key is refused and accepted, a
// link gets the end the person chose, is listed, copied and deleted, and its address then is closed.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { Browser, Page } from "@playwright/test"
import { resolveRepo } from "../../src/core/paths.ts"
import { linkId } from "../../src/core/share/link.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { shipstatic } from "../helpers/shipstatic.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const shots = process.env.QUALITYLAYER_DOCS_SHOTS
const FILE = "docs/artifacts/tide.html"
const TIDE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tide table</title></head><body><h1>High water at six</h1></body></html>`

let ship: ReturnType<typeof shipstatic>
let repo: Awaited<ReturnType<typeof tmpRepo>>
let server: Awaited<ReturnType<typeof startCockpit>>
let browser: Browser
let page: Page
let project = ""

beforeAll(async () => {
  if (chrome === null) return
  await ensureBuilt()
  ship = shipstatic()
  repo = await tmpRepo()
  Object.assign(repo.env, ship.env, { QUALITYLAYER_CHROME: chrome })
  await mkdir(join(repo.repo, "docs/artifacts"), { recursive: true })
  await Bun.write(join(repo.repo, FILE), TIDE)
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  await registerProject(ctx, ref.data)
  project = ref.data.id
  server = await startCockpit(repo)
  browser = await chromium.launch({
    ...{ executablePath: chrome, headless: true },
    args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"],
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.base })
  page = await context.newPage()
  await page.goto(await pairedUrl(`${server.base}/?token=${server.token}&in=app#/settings/sharing`))
  const skip = page.locator(
    '[data-testid="tour"] button.skip, [data-testid="blocked"] .foot button',
  )
  await page.addLocatorHandler(skip, () => skip.first().click())
}, 240_000)

afterAll(async () => {
  if (chrome === null) return
  await browser?.close()
  await server?.stop()
  ship?.stop()
  await repo?.cleanup()
})

const settings = () => page.getByTestId("sharing-settings")
const picture = async (name: string) => {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) })
}
const goTo = async (hash: string) => {
  await page.goto(`${server.base}/${hash}`)
  await page.reload()
}

async function makeLink(life: string): Promise<string> {
  const card = page.getByTestId("share-card")
  await card.getByRole("radio", { name: life }).click()
  await card.getByRole("button", { name: "Create link" }).click()
  await webExpect(card.getByRole("button", { name: "Copy link and password" })).toBeVisible()
  return `https://${await card.getByTestId("share-address").textContent()}/`
}

test.skipIf(chrome === null)(
  "a key is tested before it is saved, and lets the person say how long links work and end them",
  async () => {
    await webExpect(settings().getByText("No link yet")).toBeVisible()
    await settings().getByRole("button", { name: "Enter key…" }).click()
    await settings().getByLabel("ShipStatic key").fill("ship-0123456789")
    await settings().getByRole("button", { name: "Save" }).click()
    await webExpect(settings().getByRole("alert")).toBeVisible()
    await picture("sharing-key-refused")
    await settings().getByLabel("ShipStatic key").fill(ship.key)
    await settings().getByRole("button", { name: "Save" }).click()
    await webExpect(settings().getByText("ShipStatic accepts it")).toBeVisible()
    expect(await page.content()).not.toContain(ship.key)

    await goTo(`#/artifact/${project}/${encodeURIComponent(FILE)}`)
    await page.getByTestId("share-trigger").click()
    const first = await makeLink("30 days")
    const card = page.getByTestId("share-card")
    await card.getByRole("button", { name: "New link" }).click()
    const second = await makeLink("No end")
    await webExpect(card.getByText("1 earlier link still works")).toBeVisible()
    await picture("sharing-card")
    const held = ship.account.held.map(({ url, expires }) => [linkId(`${url}/`), expires !== null])
    expect(held).toEqual([
      [linkId(first), true],
      [linkId(second), false],
    ])

    await card.getByRole("button", { name: "All links" }).click()
    const rows = settings().getByTestId("shared-link")
    await webExpect(rows).toHaveCount(1)
    await webExpect(rows).toContainText("No end date")
    await settings().getByRole("button", { name: "Copy password" }).click()
    await webExpect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toMatch(/^\S{6}-/)
    await settings().getByRole("button", { name: "1 earlier link" }).click()
    await picture("sharing-list")

    ship.account.set.deletes = "later"
    const early = rows.nth(1)
    await early.getByRole("button", { name: "Delete link" }).click()
    await early.getByRole("button", { name: "Delete link" }).click()
    await webExpect(early).toContainText("Deleting. It may still open", { timeout: 40_000 })
    await picture("sharing-deleting")
    ship.account.finish(new URL(first).hostname)
    await webExpect(rows).toHaveCount(1, { timeout: 40_000 })

    ship.account.set.deletes = "at once"
    await rows.getByRole("button", { name: "Delete link" }).click()
    await rows.getByRole("button", { name: "Delete link" }).click()
    await webExpect(rows).toContainText("Deleted, the link no longer opens")
    await webExpect(settings().getByText("No link yet")).toBeVisible()
    expect(ship.account.held).toEqual([])

    await settings().getByRole("button", { name: "Remove", exact: true }).click()
    await settings().getByRole("button", { name: "Remove key" }).click()
    await webExpect(settings().getByRole("button", { name: "Enter key…" })).toBeVisible()
  },
  180_000,
)

test.skipIf(chrome === null)(
  "a key in the page stops the link and the file until the person says so",
  async () => {
    const before = ship.account.held.length
    const token = `ghp_${"a1B2c3D4e5F6".repeat(3)}`
    await Bun.write(join(repo.repo, FILE), TIDE.replace("at six", `at six ${token}`))
    await goTo(`#/artifact/${project}/${encodeURIComponent(FILE)}`)
    await page.getByTestId("share-trigger").click()
    const card = page.getByTestId("share-card")
    await card.getByRole("button", { name: "Create link" }).click()
    const found = card.getByTestId("share-key-found")
    await webExpect(found).toContainText("This page seems to contain a key. Nothing was")
    await webExpect(found).not.toContainText(token)
    await picture("sharing-key-found")
    expect(ship.account.held).toHaveLength(before)
    await found.getByRole("button", { name: "Go back" }).click()
    await card.getByRole("button", { name: "Create link" }).click()
    await found.getByRole("button", { name: "Share anyway" }).click()
    await webExpect(card.getByRole("button", { name: "Copy link and password" })).toBeVisible()

    await card.getByRole("radio", { name: "File" }).click()
    await card.getByRole("button", { name: "Export HTML" }).click()
    await found.getByRole("button", { name: "Save anyway" }).click()
    await webExpect(card.getByRole("button", { name: "Export again" })).toBeVisible()

    for (const format of ["Markdown", "PDF"]) {
      await card.getByText(format, { exact: true }).click()
      await card.getByRole("button", { name: `Export ${format}` }).click()
      await webExpect(found).toContainText("This page seems to contain a key. Nothing was")
      await webExpect(found).not.toContainText(token)
      await found.getByRole("button", { name: "Save anyway" }).click()
      await webExpect(card.getByRole("button", { name: "Export again" })).toBeVisible()
    }
  },
  120_000,
)
