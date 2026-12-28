// An artifact that is a folder, in the real App on a built binary: it opens interactive in the artifact
// frame (its sandbox and no-network policy unchanged), a button in a React page counts, its in-memory
// storage works, a link to its other page switches the page in the picker, and comments belong to their page.

import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { join } from "node:path"
import { test as base, expect } from "@playwright/test"
import { actualSize, commentHere, startEdit } from "../helpers/artifactView.ts"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"
import { expectOpenPage, pagePicker, pageRows, pickPage } from "../helpers/pagePicker.ts"

type FolderApp = {
  base: string
  pair: () => Promise<string>
  id: string
  repo: string
  env: Record<string, string>
  binary: string
}
const root = new URL("../..", import.meta.url).pathname

const test = base.extend<object, { folderApp: FolderApp }>({
  folderApp: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright inspects the fixture parameter shape
    async ({}, use) => {
      const binary = builtAppBinary(root)
      const made = spawnSync("bun", [join(root, "tests/helpers/artifactFolderAppFixture.ts")], {
        cwd: root,
        encoding: "utf8",
        timeout: 120000,
      })
      if (made.status !== 0) throw new Error(made.stderr || made.stdout)
      const fixture = JSON.parse(made.stdout.trim().split("\n").at(-1) as string) as {
        root: string
        repo: string
        home: string
        env: Record<string, string>
        id: string
      }
      const port = await new Promise<number>((resolve, reject) => {
        const probe = createServer()
        probe.once("error", reject)
        probe.listen(0, "127.0.0.1", () => {
          const address = probe.address()
          if (!address || typeof address === "string") throw new Error("No local test port")
          probe.close(() => resolve(address.port))
        })
      })
      const app = await withBuiltAppProcess(
        binary,
        ["serve", "--port", String(port)],
        fixture,
        async (server, stop) => {
          let lock: { port: number; token: string; pid: number } | undefined
          for (let n = 0; n < 100 && !lock; n++) {
            try {
              const found = JSON.parse(
                readFileSync(join(fixture.home, ".qualitylayer/cockpit.lock"), "utf8"),
              )
              if (found.pid === server.pid) lock = found
            } catch {}
            if (!lock) await new Promise((resolve) => setTimeout(resolve, 50))
          }
          if (!lock) throw new Error("The App server did not become ready")
          const address = `http://127.0.0.1:${lock.port}`
          const token = lock.token
          const pair = async () => {
            const response = await fetch(`${address}/api/pair`, {
              method: "POST",
              headers: {
                origin: address,
                "x-qualitylayer-token": token,
                "content-type": "application/json",
              },
              body: "{}",
            })
            if (!response.ok) throw new Error(`Pairing refused: ${response.status}`)
            const code = ((await response.json()) as { code: string }).code
            return `${address}/pair/${code}`
          }
          return {
            base: address,
            pair,
            id: fixture.id,
            repo: fixture.repo,
            env: fixture.env,
            binary,
            stop,
          }
        },
      )
      try {
        await use(app)
      } finally {
        await app.stop()
      }
    },
    { scope: "worker", timeout: 180000 },
  ],
})

test("registered source refreshes HTML, CSS and modules on the selected page and keeps the expanded reader", async ({
  page,
  folderApp,
}) => {
  await page.goto(await folderApp.pair())
  await page.goto(
    `${folderApp.base}/?in=app#/artifact/${folderApp.id.split("~")[0]}/${encodeURIComponent(".qualitylayer/artifacts/live-model/settings.html")}/Details`,
  )
  const frame = page.frameLocator("iframe.dg-frame")
  await expect(frame.locator("#agent-label")).toHaveText("Initial code")
  const canvas = page.getByTestId("artifact-canvas")
  await expect.poll(() => canvas.evaluate((node) => node.scrollTop)).toBeGreaterThan(100)
  await expectOpenPage(page, "Settings")
  await canvas.focus()
  await page.keyboard.press("f")
  await expect(page.getByTestId("shell")).toHaveAttribute("data-nav", "closed")
  await expect(page.getByTestId("artifact-shell")).toHaveAttribute("data-side", "closed")
  await expect.poll(() => canvas.getAttribute("data-scale")).not.toBeNull()
  // The position to keep is the one the page settled at: a machine that is fast enough reads it before the
  // section landing and the refit after the expand have finished their last pixels.
  let last = Number.NaN
  await expect
    .poll(
      async () => {
        const now = await canvas.evaluate((node) => node.scrollTop)
        const steady = now === last
        last = now
        return steady
      },
      { intervals: [200] },
    )
    .toBe(true)
  const position = last
  await page
    .locator("iframe.dg-frame")
    .evaluate((node) => node.setAttribute("data-owned-frame", "same"))
  await writeFile(join(folderApp.repo, "prototype/style.css"), "#agent-label{color:rgb(111,22,33)}")
  await expect
    .poll(() => frame.locator("#agent-label").evaluate((node) => getComputedStyle(node).color))
    .toBe("rgb(111, 22, 33)")
  await writeFile(
    join(folderApp.repo, "prototype/live.js"),
    'document.querySelector("#agent-label").textContent="Changed by agent";',
  )
  await expect(frame.locator("#agent-label")).toHaveText("Changed by agent")
  const path = join(folderApp.repo, "prototype/settings.html")
  await writeFile(
    path,
    readFileSync(path, "utf8").replace("<h2>Details</h2>", "<h2>Updated details</h2>"),
  )
  await expect(frame.getByRole("heading", { name: "Updated details" })).toBeAttached()
  await expect(page.locator("iframe.dg-frame")).toHaveAttribute("data-owned-frame", "same")
  await expectOpenPage(page, "Settings")
  expect(Math.abs((await canvas.evaluate((node) => node.scrollTop)) - position)).toBeLessThan(3)
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
})

test("a folder artifact clicks like the real thing and follows its own links, offline", async ({
  page,
  folderApp,
}, info) => {
  const errors: string[] = []
  const outside: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  await page.goto(await folderApp.pair())
  page.on("request", (request) => {
    if (!request.url().startsWith(folderApp.base) && !request.url().startsWith("data:"))
      outside.push(request.url())
  })
  await page.goto(
    `${folderApp.base}/?in=app#/task/${encodeURIComponent(folderApp.id)}/${encodeURIComponent("artifacts/two-pages/index.html")}`,
  )
  await expectOpenPage(page, "Two pages", "1 of 2")
  await pagePicker(page).click()
  await expect(pageRows(page)).toHaveText(["Two pages", "Settings page"])
  await expect(pageRows(page).first()).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")

  // Playwright's hit test does not follow a scaled frame: look at the artifact at 100 %, as a person can.
  await actualSize(page)

  // The frame is the artifact frame as it always was.
  const iframe = page.locator("iframe.dg-frame")
  await expect(iframe).toHaveAttribute("sandbox", "allow-scripts")
  const frame = page.frameLocator("iframe.dg-frame")

  // A React button counts: scripts run, state changes, outside Edit.
  const button = frame.locator("#count")
  await expect(button).toHaveText("Count 0")
  await button.click()
  await button.click()
  await expect(button).toHaveText("Count 2")
  // The sandboxed frame has no storage; the stand-in is in memory.
  await expect(frame.locator("#stored")).toHaveText("2")
  // The script that holds "</script>" and "<!--" ran, and the picture and the CDN script are as packed.
  await expect(frame.locator("#marker")).toHaveText("<script></script><!--")
  await expect(frame.locator("#dot")).toHaveJSProperty("complete", true)
  await expect(frame.locator("h1")).toHaveText("Counter")

  // A link to the other page switches the page in the picker, not the frame's address.
  await frame.locator("#to-settings").click()
  await expectOpenPage(page, "Settings page", "2 of 2")
  await expect(frame.locator("h1")).toHaveText("Settings")
  await frame.locator("#to-home").click()
  await expectOpenPage(page, "Two pages", "1 of 2")
  await expect(frame.locator("#count")).toHaveText("Count 0")

  // Edit on the settings page opens the comment field for that page's own element.
  await pickPage(page, "Settings page")
  await expect(frame.locator("h1")).toHaveText("Settings")
  await startEdit(page)
  await frame.locator("h1").click()
  await commentHere(page)
  const field = page.getByTestId("quick-ask")
  await expect(field).toBeVisible()
  await field.getByRole("textbox").fill("Settings heading too small")
  await expect(field.getByRole("textbox")).toHaveValue("Settings heading too small")

  expect(errors).toEqual([])
  expect(outside).toEqual([])
  await info.attach("folder-artifact", { body: await page.screenshot(), contentType: "image/png" })
})

test("a folder artifact of ES modules and React runs in the built binary", async ({
  page,
  folderApp,
}) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  await page.goto(await folderApp.pair())
  await page.goto(
    `${folderApp.base}/?in=app#/task/${encodeURIComponent(folderApp.id)}/${encodeURIComponent("artifacts/modules/index.html")}`,
  )
  // One page: no picker. The page is its modules, bundled, and React from the binary.
  await expect(page.getByTestId("task-head").getByRole("heading")).toHaveText("Modules")
  await expect(pagePicker(page)).toHaveCount(0)
  await actualSize(page)
  const button = page.frameLocator("iframe.dg-frame").locator("#mod-count")
  await expect(button).toHaveText("hello world 0")
  await button.click()
  await expect(button).toHaveText("hello world 1")
  expect(errors).toEqual([])
})
