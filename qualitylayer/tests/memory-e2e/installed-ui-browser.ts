import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { expect } from "@playwright/test"
import { chromium } from "../helpers/chromium.ts"
import { ensureInstalledServer, installedAPI } from "./installed-ui-api.ts"
import { assertInstalledCandidate, type InstalledUIFixture } from "./installed-ui-fixture.ts"

const [fixturePath] = process.argv.slice(2)
if (!fixturePath) throw new Error("usage: bun installed-ui-browser.ts <fixture.json>")
const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as InstalledUIFixture
await assertInstalledCandidate(fixture)
const server = await ensureInstalledServer(fixture, fixture.profiles.alice)
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--disable-background-networking",
    "--disable-sync",
    "--use-mock-keychain",
    "--password-store=basic",
  ],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
const errors: string[] = []
page.on("pageerror", (error) => errors.push(error.message))
try {
  const pair = new URL(server.url)
  pair.hash = "/settings/memory"
  await page.goto(pair.toString())
  const settings = page.getByTestId("memory-settings")
  await expect(settings.getByText("Search to find more.")).toBeVisible()
  await expect(settings.locator(".q-memory-item")).toHaveCount(4)
  await expect(settings.getByRole("button", { name: "Next", exact: true })).toHaveCount(0)
  const search = settings.getByRole("searchbox", { name: "Search saved memories" })
  await search.fill("schema")
  await search.press("Enter")
  await expect(settings.locator(".q-memory-item")).toHaveCount(20)
  await settings.getByRole("button", { name: "Next", exact: true }).click()
  await expect(settings.locator(".q-memory-item")).not.toHaveCount(20)
  await settings.getByRole("button", { name: "Clear filters", exact: true }).click()
  await expect(settings.locator(".q-memory-item")).toHaveCount(4)
  await settings.getByRole("button", { name: "Import from Pilot Shell", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "Choose project", exact: true }).click()
  await dialog.getByRole("searchbox", { name: "Search projects" }).fill("installed-schema")
  await dialog.getByRole("searchbox", { name: "Search projects" }).press("Enter")
  await dialog.getByRole("button", { name: "Select installed-schema", exact: true }).click()
  await dialog
    .getByLabel("Memory files", { exact: true })
    .setInputFiles([fixture.pilot.schema, fixture.pilot.retries])
  await dialog.getByRole("button", { name: "Import memories", exact: true }).click()
  await expect(
    dialog.getByText("2 imported · 0 updated · 0 skipped", { exact: true }),
  ).toBeVisible()
  await page.screenshot({ path: join(fixture.root, "compiled-browser-pilot-receipt.png") })
  await dialog.getByRole("button", { name: "Import memories", exact: true }).click()
  await expect(
    dialog.getByText("0 imported · 0 updated · 2 skipped", { exact: true }),
  ).toBeVisible()
  const pilot = await installedAPI(
    server,
    `/api/memory/records?project=${fixture.record.project}&source=pilot&limit=20`,
  )
  expect(pilot.items).toHaveLength(2)
  expect(new Set(pilot.items.map((item: { id: string }) => item.id)).size).toBe(2)
  expect(pilot.items.every((item: { visibility: string }) => item.visibility === "private")).toBe(
    true,
  )
  expect(errors).toEqual([])
  const proof = {
    version: fixture.version,
    cliHash: fixture.cliHash,
    nativeHash: fixture.nativeHash,
    sourceCommit: fixture.sourceCommit,
    fixture: fixture.root,
    server:
      "actual installed CLI server; no demo, overlay, response interception, or injected product state",
    browser: "fresh automated Chrome context; no personal browser profile",
    defaultRecent: 4,
    searchedPage: 20,
    clearedRecent: 4,
    pilot: { imported: 2, distinctSameBasenameIds: true, private: true, exactReimportSkipped: 2 },
    pageErrors: errors,
    boundary: "Browser FileInput supplement; native macOS picker completion remains unverified",
  }
  await writeFile(
    join(fixture.root, "compiled-browser-proof.json"),
    `${JSON.stringify(proof, null, 2)}\n`,
  )
  console.log(
    JSON.stringify({
      evidence: join(fixture.root, "compiled-browser-proof.json"),
      version: fixture.version,
      passed: true,
    }),
  )
} finally {
  await context.close()
  await browser.close()
}
