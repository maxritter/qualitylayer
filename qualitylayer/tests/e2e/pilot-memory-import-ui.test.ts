import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { concept, pilotDatabase, sourceHashes } from "../core/pilot-source-fixture.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { BINARY, ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect as browserExpect } from "../helpers/webExpect.ts"

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")
const STOP_RECORDS = 96
const CLOSE_RECORDS = 32
async function enter(page: Page, url: string) {
  await page.goto(await pairedUrl(url))
  await browserExpect
    .poll(
      async () => {
        if (await page.getByTestId("memory-settings").isVisible()) return true
        const tour = page.getByTestId("tour")
        if (await tour.isVisible()) await tour.locator("button.skip").click()
        const welcome = page.getByTestId("blocked")
        if (await welcome.isVisible()) {
          const button = welcome.locator(".foot button")
          if (await button.isEnabled()) await button.click()
        }
        return false
      },
      { timeout: 45_000 },
    )
    .toBe(true)
}
async function openSource(page: Page, path: string, kind = "Pilot memory folder") {
  await page.getByRole("button", { name: "Import from Pilot Shell", exact: true }).click()
  const dialog = page.getByRole("dialog")
  if (kind !== "Pilot memory folder")
    await dialog.getByRole("radio", { name: new RegExp(kind) }).check()
  await dialog.getByRole("textbox", { name: kind, exact: true }).fill(path)
  return dialog
}
async function chooseYours(page: Page) {
  const dialog = page.getByRole("dialog")
  for (const control of await dialog.getByRole("combobox").all()) {
    await control.click()
    await page.getByRole("option", { name: "Yours · every project", exact: true }).click()
  }
}
async function readyImport(page: Page) {
  const action = page.getByRole("dialog").getByRole("button", { name: /^Import \d+ memories$/ })
  await browserExpect(action).toBeEnabled()
  return action
}
async function geometry(page: Page) {
  await page.getByRole("dialog").evaluate(async (dialog) => {
    const overlay = document.querySelector('[data-slot="dialog-overlay"]')
    const animations = [...dialog.getAnimations(), ...(overlay?.getAnimations() ?? [])]
    await Promise.all(animations.map((animation) => animation.finished))
  })
  const measured = await page.getByRole("dialog").evaluate((dialog) => {
    const root = dialog.getBoundingClientRect()
    const actions = dialog.querySelector(".q-pilot-actions")
    const body = dialog.querySelector(".q-pilot-body")
    if (!actions || !body) throw new Error("Expected the dialog's actions row and body")
    const footer = actions.getBoundingClientRect()
    return {
      root: { x: root.x, y: root.y, right: root.right, bottom: root.bottom },
      footer: { y: footer.y, bottom: footer.bottom },
      horizontalOverflow: dialog.scrollWidth - dialog.clientWidth,
      bodyScrollable: body.scrollHeight > body.clientHeight,
      display: getComputedStyle(dialog).display,
      background: getComputedStyle(dialog).backgroundColor,
      viewport: { width: innerWidth, height: innerHeight },
    }
  })
  expect(measured.display).toBe("flex")
  expect(measured.horizontalOverflow).toBeLessThanOrEqual(2)
  expect(measured.root.x).toBeGreaterThanOrEqual(0)
  expect(measured.root.right).toBeLessThanOrEqual(measured.viewport.width)
  expect(measured.footer.y).toBeGreaterThanOrEqual(0)
  expect(measured.footer.bottom).toBeLessThanOrEqual(measured.viewport.height)
  return measured
}

test("compiled Pilot import keeps source bytes and actual private results through review, Stop, retry and close", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("This acceptance check requires the real browser driver")
  await ensureBuilt()
  const fixture = await tmpRepo()
  const output = process.env.QUALITYLAYER_PILOT_PROOF_DIR ?? join(fixture.root, "pilot-ui-proof")
  await mkdir(output, { recursive: true })
  const memory = join(fixture.root, "pilot-memory")
  await mkdir(memory)
  const file = join(memory, "pilot-memory.db")
  const db = pilotDatabase(file)
  db.query("INSERT INTO memory_project_checkouts VALUES (?,?)").run("Example", fixture.repo)
  const knowledge = join(memory, "knowledge", digest(fixture.repo))
  await mkdir(knowledge, { recursive: true })
  const knowledgeFile = join(knowledge, "browser-rule.md")
  await writeFile(
    knowledgeFile,
    concept(
      "Keep imported text inert",
      "<script>globalThis.__pilotExecuted = true</script>\nImported text stays data.",
      "source_uid: browser-private-rule\n",
    ),
  )
  const before = await sourceHashes(file)
  const knowledgeBefore = digest(await readFile(knowledgeFile))
  const initialized = await fixture.run(["memory", "overview", "--json"])
  expect(initialized.code).toBe(0)
  const server = await startCockpit(fixture)
  const browser = await chromium.launch({
    executablePath: chrome,
    args: [
      "--disable-background-networking",
      "--disable-sync",
      "--use-mock-keychain",
      "--password-store=basic",
    ],
  })
  const pageErrors: string[] = []
  const requests = new Set<string>()
  const migrationTraffic: unknown[] = []
  const cases: unknown[] = []
  const watch = (page: Page) => {
    page.on("pageerror", (error) => pageErrors.push(error.message))
    page.on("request", (request) => requests.add(request.url()))
    page.on("response", (response) => {
      const route = new URL(response.url()).pathname
      if (!route.startsWith("/api/memory/import/pilot/")) return
      void response
        .json()
        .then((body) => {
          const { imported, alreadyImported, leftOut, failed, state, receipt, error } = body
          migrationTraffic.push({
            route,
            status: response.status(),
            imported,
            alreadyImported,
            leftOut,
            failed,
            state,
            receipt,
            error,
          })
        })
        .catch(() =>
          migrationTraffic.push({
            route,
            status: response.status(),
            body: "Response unavailable after its context closed",
          }),
        )
    })
  }
  const url = `${server.base}/?token=${server.token}&in=app#/settings/memory`
  try {
    const uiReceipt = process.env.QUALITYLAYER_TEST_UI_RECEIPT
    if (!uiReceipt)
      throw new Error("Acceptance requires the normal private binary/UI admission receipts")
    await writeFile(
      join(output, "candidate.json"),
      JSON.stringify(
        {
          binarySha256: digest(await readFile(BINARY)),
          generatedUI: JSON.parse(await readFile(uiReceipt, "utf8")),
          boundary:
            "Private normal captured build includes unrelated current checkout work; Pilot source is separately bound by its44-file manifest. Source data are isolated fixtures. No provider or installed-App claim.",
        },
        null,
        2,
      ),
    )
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      const page = await context.newPage()
      watch(page)
      try {
        await enter(page, url)
        const dialog = await openSource(page, memory)
        const sourceGeometry = await geometry(page)
        await page.screenshot({ path: join(output, "source.png") })
        await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
        await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
        await dialog.getByText("Review records", { exact: true }).first().click()
        await browserExpect(
          dialog.getByText("Use a single transaction", { exact: true }),
        ).toBeVisible()
        expect(await page.evaluate(() => "__pilotExecuted" in globalThis)).toBe(false)
        await dialog.getByRole("combobox").first().click()
        await page.getByRole("option", { name: "Choose project…", exact: true }).click()
        await dialog.getByRole("searchbox", { name: "Search projects" }).fill("repo")
        await dialog.getByRole("searchbox", { name: "Search projects" }).press("Enter")
        await dialog.getByRole("button", { name: "Select repo", exact: true }).click()
        const action = await readyImport(page)
        await browserExpect(async () => {
          await action.focus()
          await browserExpect(action).toBeFocused({ timeout: 500 })
        }).toPass()
        const mappingGeometry = await geometry(page)
        await page.screenshot({ path: join(output, "mapping.png") })
        await action.press("Enter")
        await browserExpect(dialog.locator("#pilot-receipt")).toBeVisible()
        const firstReceipt = await dialog.getByRole("status").innerText()
        await page.screenshot({ path: join(output, "receipt.png") })
        await dialog.getByRole("button", { name: "Import same source again", exact: true }).click()
        await browserExpect(
          dialog.getByRole("heading", { name: "No new memories to import", exact: true }),
        ).toBeVisible()
        const repeated = await dialog.getByRole("status").innerText()
        expect(repeated).toContain("0 imported")
        await dialog.getByRole("button", { name: "View imported memories", exact: true }).click()
        await browserExpect(dialog).toHaveCount(0)
        await browserExpect(
          page.getByRole("combobox", { name: "Memory source", exact: true }),
        ).toContainText("Imported from Pilot")
        await browserExpect(page.locator(".q-memory-item").first()).toBeVisible()
        await page.getByRole("button", { name: "Import from Pilot Shell", exact: true }).click()
        await page.keyboard.press("Escape")
        await browserExpect(dialog).toHaveCount(0)
        cases.push({
          sourceGeometry,
          mappingGeometry,
          firstReceipt,
          repeated,
          keyboardImport: true,
          escapeSource: true,
          pilotListReached: true,
        })
      } finally {
        await context.close()
      }
    }
    const context = await browser.newContext({
      viewport: { width: 1024, height: 720 },
      colorScheme: "dark",
    })
    const page = await context.newPage()
    watch(page)
    try {
      await enter(page, url)
      let dialog = await openSource(page, file, "Pilot SQLite database")
      await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
      await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
      await browserExpect(
        dialog.getByText(
          "A database does not contain private knowledge documents. Choose their memory folder to include them.",
          { exact: true },
        ),
      ).toBeVisible()
      await dialog
        .getByRole("textbox", { name: "Private knowledge memory folder (optional)", exact: true })
        .fill(memory)
      await browserExpect(
        dialog.getByRole("button", { name: /^Import \d+ memories$/ }),
      ).toBeDisabled()
      await dialog.getByRole("button", { name: "Scan selected folders", exact: true }).click()
      await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
      await chooseYours(page)
      const scanCount = await dialog.getByRole("status").last().innerText()
      const cancelled = page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/memory/import/pilot/cancel") &&
          response.request().method() === "POST",
      )
      await page.keyboard.press("Escape")
      expect((await cancelled).status()).toBe(200)
      await browserExpect(dialog).toHaveCount(0)
      dialog = await openSource(page, memory)
      await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
      await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
      await chooseYours(page)
      const changedAction = await readyImport(page)
      await writeFile(
        join(knowledge, "added-after-preview.md"),
        concept(
          "New source record",
          "This deliberate fixture mutation requires another scan.",
          "source_uid: browser-added-rule\n",
        ),
      )
      await changedAction.click()
      await browserExpect(dialog.getByRole("alert")).toContainText(/changed|scan again/i)
      await browserExpect(
        dialog.getByRole("textbox", { name: "Pilot memory folder", exact: true }),
      ).toHaveValue(memory)
      await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
      await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
      await chooseYours(page)
      await (await readyImport(page)).click()
      await browserExpect(dialog.locator("#pilot-receipt")).toBeVisible()
      await dialog.getByRole("button", { name: "View imported memories", exact: true }).click()
      cases.push({
        databaseAloneDisclosure: true,
        explicitKnowledgeFolderRescan: true,
        countsAfterAttachedFolder: scanCount,
        escapeMappingCancelled: true,
        changedSourceRefused: true,
        changedSourceRescanImported: true,
      })

      const largeFile = join(fixture.root, "pilot-stop.db")
      const large = pilotDatabase(largeFile)
      try {
        large.exec("DELETE FROM observations; DELETE FROM session_summaries")
        const insert = large.query(
          "INSERT INTO observations(id,memory_session_id,project,type,title,narrative,shared_uid,created_at_epoch) VALUES (?,?,?,?,?,?,?,?)",
        )
        large.transaction(() => {
          for (let index = 0; index < STOP_RECORDS; index++)
            insert.run(
              index + 1,
              "stop-fixture",
              "Stop fixture",
              "pattern",
              `Stop fixture memory ${index + 1}`,
              `Preserve atomic record ${index + 1}. ${"Bound the next operation. ".repeat(25)}`,
              `browser-stop-${index}`,
              1767261600000,
            )
        })()
        const largeBefore = await sourceHashes(largeFile)
        dialog = await openSource(page, largeFile, "Pilot SQLite database")
        await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
        await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
        await chooseYours(page)
        const initialCount = (await server.json("/api/memory/overview")).total as number
        await (await readyImport(page)).click()
        await browserExpect(
          dialog.getByRole("button", { name: "Stop import", exact: true }),
        ).toBeVisible()
        await browserExpect
          .poll(async () => (await server.json("/api/memory/overview")).total as number, {
            timeout: 45_000,
            intervals: [20, 40, 80],
          })
          .toBeGreaterThan(initialCount)
        const stopReply = page.waitForResponse(
          (response) =>
            response.url().endsWith("/api/memory/import/pilot/cancel") &&
            response.request().method() === "POST",
        )
        await dialog.getByRole("button", { name: "Stop import", exact: true }).click()
        const stopped = await (await stopReply).json()
        expect(stopped.state).toBe("stopped")
        expect(stopped.receipt.imported).toBeGreaterThan(0)
        expect(stopped.receipt.imported).toBeLessThan(STOP_RECORDS)
        cases.push({ actualPartialStop: stopped })
        await browserExpect(
          dialog.getByRole("heading", { name: "Import stopped", exact: true }),
        ).toBeVisible()
        await browserExpect(dialog.getByRole("status")).toContainText(
          `${stopped.receipt.imported} imported`,
        )
        await page.screenshot({ path: join(output, "dark-1024-stopped.png") })
        await dialog.getByRole("button", { name: "Import same source again", exact: true }).click()
        await browserExpect(
          dialog.getByRole("heading", { name: "Memories imported", exact: true }),
        ).toBeVisible({ timeout: 45_000 })
        const finalCount = (await server.json("/api/memory/overview")).total as number
        expect(finalCount - initialCount).toBe(STOP_RECORDS)
        await dialog.getByRole("button", { name: "Import same source again", exact: true }).click()
        await browserExpect(
          dialog.getByRole("heading", { name: "No new memories to import", exact: true }),
        ).toBeVisible({ timeout: 45_000 })
        await dialog.getByRole("button", { name: "View imported memories", exact: true }).click()
        expect(await sourceHashes(largeFile)).toEqual(largeBefore)
        cases.push({
          actualStop: stopped,
          retryCompleted: STOP_RECORDS,
          duplicateRetryAdded: 0,
          stopSourceUnchanged: true,
        })
        large.transaction(() => {
          for (let index = STOP_RECORDS; index < STOP_RECORDS + CLOSE_RECORDS; index++)
            insert.run(
              index + 1,
              "stop-fixture",
              "Stop fixture",
              "pattern",
              `Close fixture memory ${index + 1}`,
              `Keep the atomic write when closing import ${index + 1}. ${"Bound the next operation. ".repeat(25)}`,
              `browser-stop-${index}`,
              1767261600000,
            )
        })()
        const closeBefore = await sourceHashes(largeFile)
        const beforeCloseCount = (await server.json("/api/memory/overview")).total as number
        dialog = await openSource(page, largeFile, "Pilot SQLite database")
        await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
        await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
        await chooseYours(page)
        await (await readyImport(page)).click()
        await browserExpect(
          dialog.getByRole("button", { name: "Stop import", exact: true }),
        ).toBeVisible()
        await browserExpect
          .poll(async () => (await server.json("/api/memory/overview")).total as number, {
            timeout: 45_000,
            intervals: [20, 40, 80],
          })
          .toBeGreaterThan(beforeCloseCount)
        const closeReply = page.waitForResponse(
          (response) =>
            response.url().endsWith("/api/memory/import/pilot/cancel") &&
            response.request().method() === "POST",
        )
        await dialog.getByRole("button", { name: "Close", exact: true }).click()
        await browserExpect(dialog).toHaveCount(0)
        const closed = await (await closeReply).json()
        expect(["stopped", "complete"]).toContain(closed.state)
        expect(closed.receipt.imported).toBeGreaterThan(0)
        expect(closed.receipt.imported).toBeLessThanOrEqual(CLOSE_RECORDS)
        dialog = await openSource(page, largeFile, "Pilot SQLite database")
        await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
        await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
        await chooseYours(page)
        await (await readyImport(page)).click()
        await browserExpect(dialog.locator("#pilot-receipt")).toBeVisible({ timeout: 45_000 })
        expect(((await server.json("/api/memory/overview")).total as number) - initialCount).toBe(
          STOP_RECORDS + CLOSE_RECORDS,
        )
        await dialog.getByRole("button", { name: "View imported memories", exact: true }).click()
        expect(await sourceHashes(largeFile)).toEqual(closeBefore)
        cases.push({
          closeDuringApply: closed,
          closeDidNotTrap: true,
          reopenedSourceFinished: STOP_RECORDS + CLOSE_RECORDS,
          closeSourceUnchanged: true,
        })
      } finally {
        large.close()
      }
      await browserExpect(page.locator(".q-memory-item").first()).toBeVisible()
    } finally {
      await context.close()
    }
    expect(await sourceHashes(file)).toEqual(before)
    expect(digest(await readFile(knowledgeFile))).toBe(knowledgeBefore)
    expect(pageErrors).toEqual([])
    const outside = [...requests].filter(
      (request) => /^https?:/.test(request) && !request.startsWith(`${server.base}/`),
    )
    expect(outside).toEqual([])
    const rows = await server.json("/api/memory/records?source=pilot&limit=100")
    expect(
      (rows.items as { visibility: string }[]).every((row) => row.visibility === "private"),
    ).toBe(true)
    await writeFile(
      join(output, "actual-ui-proof.json"),
      JSON.stringify(
        {
          cases,
          sourceBytesUnchanged: true,
          originalKnowledgeUnchanged: true,
          browserOutsideNetworkRequests: outside,
          pageErrors,
          migrationTraffic,
          boundaries:
            "Actual captured compiled server, real canonical catalog, real browser controls and readonly native source reads. Source/destination homes are disposable fixtures. No intercepted API success, provider claim, installation or user Pilot data.",
        },
        null,
        2,
      ),
    )
  } catch (error) {
    const destination = await server
      .api("/api/memory/overview", { signal: AbortSignal.timeout(2000) })
      .then((response) => response.json())
      .catch((cause) => ({ unavailable: String(cause) }))
    await writeFile(
      join(output, "failed-ui-proof.json"),
      JSON.stringify(
        {
          cases,
          migrationTraffic,
          pageErrors,
          destination,
          failure: String(error),
          sourceHashes: await sourceHashes(file),
          expectedSourceHashes: before,
          originalKnowledgeUnchanged: digest(await readFile(knowledgeFile)) === knowledgeBefore,
        },
        null,
        2,
      ),
    )
    throw error
  } finally {
    await browser.close()
    await server.kill()
    db.close()
    fixture.cleanup()
  }
}, 180_000)
