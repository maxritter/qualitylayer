import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { version as appVersion } from "../../package.json"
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

test("compiled Pilot import keeps source bytes and actual private results through review, Stop, retry and close in both themes and narrow layouts", async () => {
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
    for (const theme of ["light", "dark"] as const)
      for (const width of [1280, 390]) {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme: theme,
        })
        const page = await context.newPage()
        watch(page)
        try {
          await enter(page, url)
          const actualTheme = await page.evaluate(() => ({
            scheme: getComputedStyle(document.documentElement).colorScheme,
            background: getComputedStyle(document.documentElement)
              .getPropertyValue("--ql-bg")
              .trim(),
          }))
          expect(actualTheme.scheme).toBe(theme)
          expect(theme === "dark" ? ["#191c21"] : ["#fff", "#ffffff"]).toContain(
            actualTheme.background,
          )
          const dialog = await openSource(page, memory)
          const sourceGeometry = await geometry(page)
          await page.screenshot({ path: join(output, `${theme}-${width}-source.png`) })
          await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
          await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
          await dialog.getByText("Review records", { exact: true }).first().click()
          await browserExpect(
            dialog.getByText("Use a single transaction", { exact: true }),
          ).toBeVisible()
          expect(await page.evaluate(() => "__pilotExecuted" in globalThis)).toBe(false)
          if (theme === "light" && width === 1280) {
            await dialog.getByRole("combobox").first().click()
            await page.getByRole("option", { name: "Choose project…", exact: true }).click()
            await dialog.getByRole("searchbox", { name: "Search projects" }).fill("repo")
            await dialog.getByRole("searchbox", { name: "Search projects" }).press("Enter")
            await dialog.getByRole("button", { name: "Select repo", exact: true }).click()
          } else await chooseYours(page)
          const action = await readyImport(page)
          await browserExpect(async () => {
            await action.focus()
            await browserExpect(action).toBeFocused({ timeout: 500 })
          }).toPass()
          const mappingGeometry = await geometry(page)
          await page.screenshot({ path: join(output, `${theme}-${width}-mapping.png`) })
          await action.press("Enter")
          await browserExpect(dialog.locator("#pilot-receipt")).toBeVisible()
          const firstReceipt = await dialog.getByRole("status").innerText()
          await page.screenshot({ path: join(output, `${theme}-${width}-receipt.png`) })
          await dialog
            .getByRole("button", { name: "Import same source again", exact: true })
            .click()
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
            theme,
            width,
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
// The normal private runner supplies compiled binary/UI/key admission. This test does not repeat Stop.
for (const theme of ["light", "dark"] as const)
  for (const width of [1280, 390])
    test(`closed Memory page matches its canonical model header, navigation and controls before import and after Done in ${theme} at ${width}px`, async () => {
      const { packArtifactPage } = await import("../../src/core/artifact/pack.ts")
      const { reactRuntime } = await import("../../src/server/react-runtime.ts")
      const { withCsp } = await import("../../src/ui/reader/ArtifactFrame.tsx")
      const modelRoot = join(import.meta.dir, "../../artifacts/app/app-model")
      const packed = await packArtifactPage(modelRoot, "settings-memory.html", reactRuntime)
      if (!packed.ok) throw new Error("The canonical Memory model did not pack")
      const model = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () =>
          new Response(withCsp(packed.data.html), {
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      })
      await ensureBuilt()
      const fixture = await tmpRepo()
      const output = process.env.QUALITYLAYER_PILOT_PROOF_DIR
        ? join(process.env.QUALITYLAYER_PILOT_PROOF_DIR, `closed-memory-${theme}-${width}`)
        : join(fixture.root, "pilot-memory-parity")
      await mkdir(output, { recursive: true })
      const source = join(fixture.root, "pilot-memory.db")
      const database = pilotDatabase(source)
      const beforeSource = await sourceHashes(source)
      expect((await fixture.run(["memory", "overview", "--json"])).code).toBe(0)
      const server = await startCockpit(fixture)
      const executable = findChrome()
      if (!executable) throw new Error("Memory parity needs the real browser driver")
      const browser = await chromium.launch({
        executablePath: executable,
        args: [
          "--disable-background-networking",
          "--disable-sync",
          "--use-mock-keychain",
          "--password-store=basic",
        ],
      })
      const cases: unknown[] = []
      const errors: string[] = []
      const view = async (page: Page, isModel: boolean) => {
        await page.getByRole("heading", { name: "Memory", exact: true }).scrollIntoViewIfNeeded()
        return page.evaluate((model) => {
          const visible = (element: Element) => {
            const rect = element.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
          }
          const rect = (element: Element | null) => {
            if (!element) return null
            const r = element.getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height }
          }
          const heading =
            [...document.querySelectorAll("h1")].find(
              (element) => element.textContent?.trim() === "Memory",
            ) ?? null
          const nav = [...document.querySelectorAll('nav[aria-label="Settings sections"]')].find(
            visible,
          )
          const sidebar = [...document.querySelectorAll('aside[aria-label="Settings"]')].find(
            visible,
          )
          const content = document.querySelector(
            model ? ".settings-page" : '[data-testid="memory-settings"]',
          )
          const directText = (element: Element) =>
            [...element.childNodes]
              .filter((node) => node.nodeType === Node.TEXT_NODE)
              .map((node) => node.textContent)
              .join("")
              .trim()
          const groupHeadings = [...(content?.querySelectorAll("h2") ?? [])]
          const countPlacement = ["Local memory", "Project Git storage"].map((name) => {
            const title = groupHeadings.find((element) => directText(element) === name)
            const text = title?.firstChild
            const count = model
              ? title?.querySelector(".st-rec")
              : title?.parentElement?.querySelector(".q-sg-end")
            if (!text || !count) return "missing"
            const label = document.createRange()
            label.selectNodeContents(text)
            return count.getBoundingClientRect().top >= label.getBoundingClientRect().bottom
              ? "stacked"
              : "inline"
          })
          const gitButtonHeights = ["Manage projects", "Restore from repository"].map(
            (name) =>
              [...(content?.querySelectorAll("button") ?? [])]
                .find((button) => button.textContent?.trim() === name)
                ?.getBoundingClientRect().height ?? 0,
          )
          return {
            countPlacement,
            gitButtonHeights,
            heading: heading?.textContent?.trim(),
            headingRect: rect(heading),
            lead: heading?.parentElement?.querySelector("p")?.textContent?.trim(),
            nav: nav
              ? [...nav.querySelectorAll("button")].map((button) => button.textContent?.trim())
              : [],
            sidebarRect: rect(sidebar ?? null),
            active: nav?.querySelector('[aria-current="page"]')?.textContent?.trim() ?? null,
            version:
              sidebar?.querySelector(model ? ".set-nav-ver" : ".q-set-ver")?.textContent?.trim() ??
              null,
            groups: groupHeadings.map(directText),
            importAction: [...document.querySelectorAll("button")].some(
              (button) =>
                button.textContent?.trim() === "Import from Pilot Shell" && visible(button),
            ),
            menuShown: [...document.querySelectorAll('button[aria-label="Menu"]')].some(visible),
            sideways: document.documentElement.scrollWidth - innerWidth,
          }
        }, isModel)
      }
      try {
        const uiReceipt = process.env.QUALITYLAYER_TEST_UI_RECEIPT
        if (!uiReceipt) throw new Error("Whole-view parity requires private compiled UI admission")
        await writeFile(
          join(output, "closed-candidate.json"),
          JSON.stringify(
            {
              binarySha256: digest(await readFile(BINARY)),
              generatedUI: JSON.parse(await readFile(uiReceipt, "utf8")),
            },
            null,
            2,
          ),
        )
        const modelFiles = await Promise.all(
          packed.data.files.map(async (path) => ({
            path,
            sha256: digest(await readFile(join(modelRoot, path))),
          })),
        )
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme: theme,
        })
        const actual = await context.newPage(),
          canonical = await context.newPage()
        actual.on("pageerror", (error) => errors.push(`App: ${error.message}`))
        canonical.on("pageerror", (error) => errors.push(`Model: ${error.message}`))
        try {
          await enter(actual, `${server.base}/?token=${server.token}&in=app#/settings/memory`)
          await canonical.goto(`http://127.0.0.1:${model.port}/settings-memory.html?removed=0`)
          await browserExpect(
            canonical.getByRole("heading", { name: "Memory", exact: true }),
          ).toBeVisible()
          const appBefore = await view(actual, false),
            modelBefore = await view(canonical, true)
          await browserExpect(actual.getByRole("dialog")).toHaveCount(0)
          await browserExpect(canonical.getByRole("dialog")).toHaveCount(0)
          await actual.screenshot({ path: join(output, `${theme}-${width}-app-before.png`) })
          await canonical.screenshot({ path: join(output, `${theme}-${width}-model-before.png`) })
          expect(appBefore.heading).toBe(modelBefore.heading)
          expect(appBefore.lead).toBe(modelBefore.lead)
          expect(appBefore.nav).toEqual(modelBefore.nav)
          expect(appBefore.active).toBe(modelBefore.active)
          const expectedAppVersion = appVersion.includes("-")
            ? `${appVersion} · Beta`
            : `${appVersion} · up to date`
          if (width !== 390) expect(appBefore.version).toBe(expectedAppVersion)
          const memoryGroups = [
            "Local memory",
            "Project Git storage",
            "Restore project lessons",
            "What travels in Git",
            "Saved memories",
            "Import",
          ]
          expect(appBefore.groups).toEqual(memoryGroups)
          expect(modelBefore.groups).toEqual(memoryGroups)
          const countPlacement = Array(2).fill(width === 390 ? "stacked" : "inline")
          expect(appBefore.countPlacement).toEqual(countPlacement)
          expect(modelBefore.countPlacement).toEqual(countPlacement)
          if (width === 390)
            for (const height of [...appBefore.gitButtonHeights, ...modelBefore.gitButtonHeights])
              expect(height).toBeGreaterThanOrEqual(44)
          expect(appBefore.menuShown).toBe(modelBefore.menuShown)
          expect(appBefore.sideways).toBeLessThanOrEqual(2)
          expect(modelBefore.sideways).toBeLessThanOrEqual(2)
          if (width === 390) {
            await actual.getByRole("button", { name: "Menu", exact: true }).click()
            await canonical.getByRole("button", { name: "Menu", exact: true }).click()
            await browserExpect(
              actual.locator('aside[aria-label="Settings"]:visible'),
            ).toBeVisible()
            await browserExpect(
              canonical.locator('aside[aria-label="Settings"]:visible'),
            ).toBeVisible()
            await browserExpect(actual.locator("aside:visible .q-set-ver")).toHaveText(
              expectedAppVersion,
            )
            await browserExpect(canonical.locator("aside:visible .set-nav-ver")).toHaveText(
              /\d+\.\d+\.\d+/,
            )
            await actual.screenshot({ path: join(output, `${theme}-${width}-app-menu.png`) })
            await canonical.screenshot({ path: join(output, `${theme}-${width}-model-menu.png`) })
            await actual.keyboard.press("Escape")
            await canonical.keyboard.press("Escape")
          }
          for (const page of [actual, canonical]) {
            for (const [action, title] of [
              ["Manage projects", "Project Git storage"],
              ["Restore from repository", "Restore from repository"],
            ]) {
              await page.getByRole("button", { name: action, exact: true }).click()
              const operation = page.getByRole("dialog", { name: title, exact: true })
              await browserExpect(operation).toBeVisible()
              const close = operation.getByRole("button", { name: "Close", exact: true })
              await close.focus()
              await browserExpect(close).toBeFocused()
              await page.keyboard.press("Escape")
              await browserExpect(operation).toHaveCount(0)
            }
          }
          const dialog = await openSource(actual, source, "Pilot SQLite database")
          await dialog.getByRole("button", { name: "Scan memories", exact: true }).click()
          await browserExpect(dialog.locator("#pilot-mapping")).toBeVisible()
          await chooseYours(actual)
          await (await readyImport(actual)).click()
          await browserExpect(dialog.locator("#pilot-receipt")).toBeVisible()
          await dialog.getByRole("button", { name: "View imported memories", exact: true }).click()
          await browserExpect(dialog).toHaveCount(0)
          await canonical
            .getByRole("button", { name: "Import from Pilot Shell", exact: true })
            .click()
          const sample = canonical.getByRole("dialog", {
            name: "Import from Pilot Shell",
            exact: true,
          })
          await sample.getByRole("button", { name: "Choose folder", exact: true }).click()
          await sample.getByRole("button", { name: "Scan memories", exact: true }).click()
          await sample.locator('[aria-label^="Destination for"]').first().click()
          await canonical
            .getByRole("option", { name: "Yours · every project", exact: true })
            .click()
          await sample.getByRole("button", { name: /^Import \d+ memories$/ }).click()
          await sample.getByRole("button", { name: "View imported memories", exact: true }).click()
          await browserExpect(sample).toHaveCount(0)
          const appAfter = await view(actual, false),
            modelAfter = await view(canonical, true)
          await actual.screenshot({ path: join(output, `${theme}-${width}-app-after.png`) })
          await canonical.screenshot({ path: join(output, `${theme}-${width}-model-after.png`) })
          expect(appAfter.nav).toEqual(modelAfter.nav)
          expect(appAfter.groups).toEqual(memoryGroups)
          expect(modelAfter.groups).toEqual(memoryGroups)
          expect(appAfter.importAction).toBe(true)
          expect(modelAfter.importAction).toBe(true)
          cases.push({
            theme,
            width,
            appBefore,
            modelBefore,
            appAfter,
            modelAfter,
            checkedProjectGitOperations: ["Manage projects", "Restore from repository"],
            countBoundary:
              "Model data is illustrative; compare shell, controls, states and layout rather than fixture counts.",
          })
        } finally {
          await context.close()
        }
        expect(errors).toEqual([])
        expect(await sourceHashes(source)).toEqual(beforeSource)
        await writeFile(
          join(output, "memory-whole-view-parity.json"),
          JSON.stringify(
            {
              cases,
              modelFiles,
              errors,
              sourceUnchanged: true,
              boundary:
                "Actual private compiled App and current canonical packed model. No production DOM injection, count normalization or screenshot workaround.",
            },
            null,
            2,
          ),
        )
      } catch (error) {
        await writeFile(
          join(output, "memory-whole-view-failure.json"),
          JSON.stringify({ cases, errors, failure: String(error) }, null, 2),
        )
        throw error
      } finally {
        await browser.close()
        await server.kill()
        model.stop(true)
        database.close()
        fixture.cleanup()
      }
    })
