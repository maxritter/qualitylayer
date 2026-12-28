// An artifact that is a folder, in the real App on a built binary: it opens interactive in the artifact
// frame (its sandbox and no-network policy unchanged), a button in a React page counts, its in-memory
// storage works, a link to its other page switches the page in the picker, and comments belong to their page.

import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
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

test("an explicit CLI browser link keeps the selected artifact page and section with the App installed", async ({
  page,
  folderApp,
}) => {
  await page.addInitScript(() => {
    const apply = () => {
      if (!document.documentElement) return false
      document.documentElement.dataset.app = "1"
      return true
    }
    if (!apply()) {
      const observer = new MutationObserver(() => {
        if (apply()) observer.disconnect()
      })
      observer.observe(document, { childList: true })
    }
  })
  const opened = spawnSync(
    folderApp.binary,
    [
      "artifact",
      "open",
      "live-model",
      "--project",
      "--page",
      "settings.html",
      "--section",
      "Details",
      "--browser",
      "--no-open",
      "--json",
    ],
    {
      cwd: folderApp.repo,
      env: folderApp.env,
      encoding: "utf8",
      timeout: 10_000,
    },
  )
  expect(opened.status, opened.stderr || opened.stdout).toBe(0)
  const result = JSON.parse(opened.stdout)
  const url = new URL(result.opened.url)
  expect(url.search).toBe("?in=browser")
  expect(result.message).toContain("Prepared a link")
  await page.goto(url.href)
  await expect(page.getByTestId("artifact-canvas")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.dataset.app)).toBe("1")
  expect(new URL(page.url()).searchParams.get("in")).toBe("browser")
  await expect(page.getByTestId("blocked")).toHaveCount(0)
  await expectOpenPage(page, "Settings")
  await expect
    .poll(() => page.getByTestId("artifact-canvas").evaluate((node) => node.scrollTop))
    .toBeGreaterThan(100)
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

test("window expansion restores all sidebar combinations and widths and refits after window resize", async ({
  page,
  folderApp,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(await folderApp.pair())
  for (const left of ["open", "closed"])
    for (const right of ["open", "closed"]) {
      await page.evaluate(
        ({ left, right }) => {
          localStorage.setItem("qualitylayer-nav", left)
          localStorage.setItem("qualitylayer-artifact-side", right)
          localStorage.setItem("qualitylayer-nav-width", "244")
          localStorage.setItem("qualitylayer-rail-width", "312")
          localStorage.setItem(
            "qualitylayer-terminal-layout",
            JSON.stringify({ position: "right", width: 368, height: 340 }),
          )
        },
        { left, right },
      )
      await page.goto(
        `${folderApp.base}/?in=app#/artifact/${folderApp.id.split("~")[0]}/${encodeURIComponent(".qualitylayer/artifacts/live-model/index.html")}`,
      )
      await page.reload()
      const shell = page.getByTestId("shell"),
        artifact = page.getByTestId("artifact-shell"),
        canvas = page.getByTestId("artifact-canvas")
      await expect(page.locator("iframe.dg-frame")).toBeVisible()
      await expect(artifact).toHaveAttribute("data-side", "closed")
      if (right === "open")
        await page.getByRole("button", { name: /Show the agent and files$/ }).click()
      // On a desktop window the task list stays as the person left it (098a48754, App Model
      // task-rail.html): an open list stays open, a collapsed one stands as the 52 px task rail.
      await expect(shell).toHaveAttribute("data-nav", left)
      await expect(artifact).toHaveAttribute("data-side", right)
      await expect
        .poll(() =>
          shell.evaluate((node) => parseFloat(getComputedStyle(node).gridTemplateColumns)),
        )
        .toBe(left === "open" ? 244 : 52)
      await expect
        .poll(() =>
          artifact.evaluate((node) =>
            parseFloat(getComputedStyle(node).gridTemplateColumns.split(" ").at(-1) ?? ""),
          ),
        )
        .toBe(right === "open" ? 368 : 0)
      const columns = await shell.evaluate((node) => getComputedStyle(node).gridTemplateColumns)
      const rightColumns = await artifact.evaluate(
        (node) => getComputedStyle(node).gridTemplateColumns,
      )
      await page.evaluate(() => {
        const witness = window as unknown as { fullscreenCalls: string[] }
        witness.fullscreenCalls = []
        document.documentElement.requestFullscreen = async () => {
          witness.fullscreenCalls.push("enter")
        }
        document.exitFullscreen = async () => {
          witness.fullscreenCalls.push("exit")
        }
      })
      await canvas.focus()
      await page.keyboard.press("+")
      await page.keyboard.press("f")
      await expect(shell).toHaveAttribute("data-nav", "closed")
      await expect(artifact).toHaveAttribute("data-side", "closed")
      await expect(page.getByTestId("artifact-zoom")).toHaveText("Fit")
      await expect.poll(() => canvas.evaluate((node) => node.clientWidth)).toBeGreaterThan(1000)
      await page.setViewportSize({ width: 1200, height: 900 })
      await expect.poll(() => canvas.evaluate((node) => node.clientWidth)).toBeGreaterThan(1150)
      await canvas.focus()
      await page.keyboard.press("f")
      await expect(shell).toHaveAttribute("data-nav", left)
      await expect(artifact).toHaveAttribute("data-side", right)
      await expect(page.getByTestId("artifact-zoom")).toHaveText("Fit")
      expect(
        await page.evaluate(
          () => (window as unknown as { fullscreenCalls: string[] }).fullscreenCalls,
        ),
      ).toEqual([])
      await page.setViewportSize({ width: 1440, height: 1000 })
      await expect
        .poll(() => shell.evaluate((node) => getComputedStyle(node).gridTemplateColumns))
        .toBe(columns)
      await expect
        .poll(() => artifact.evaluate((node) => getComputedStyle(node).gridTemplateColumns))
        .toBe(rightColumns)
    }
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

/** A source folder of twelve pages, the seventh with a title far longer than the header can hold. */
const MANY_TITLES = [
  "Home",
  "Usage",
  "Account",
  "Plan and limits",
  "Invoices",
  "Team members",
  "Billing and invoices for every workspace in the organisation, with the long title a real artifact may carry",
  "Notifications",
  "Settings",
  "Sign-in",
  "API keys",
  "Audit log",
]

async function writeManyPages(repo: string): Promise<string> {
  const registry = join(repo, ".qualitylayer/artifacts/many-pages")
  const source = join(repo, "many")
  await mkdir(registry, { recursive: true })
  await mkdir(source, { recursive: true })
  await writeFile(
    join(registry, "artifact.json"),
    JSON.stringify({ v: 1, title: "Account model", purpose: "Twelve pages", source: "many" }),
  )
  for (const [at, title] of MANY_TITLES.entries())
    await writeFile(
      join(source, at === 0 ? "index.html" : `page-${String(at).padStart(2, "0")}.html`),
      `<!doctype html><html><head><title>${title}</title></head><body><main data-screen-label="Top"><h1>${title}</h1></main></body></html>`,
    )
  return ".qualitylayer/artifacts/many-pages/index.html"
}

test("twelve pages: the picker keeps the header in one row, filters while typing and opens the first match on Enter", async ({
  page,
  folderApp,
}) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto(await folderApp.pair())
  const file = await writeManyPages(folderApp.repo)
  await page.goto(
    `${folderApp.base}/?in=app#/artifact/${folderApp.id.split("~")[0]}/${encodeURIComponent(file)}`,
  )
  await expectOpenPage(page, "Home", "1 of 12")
  const frame = page.frameLocator("iframe.dg-frame")
  await expect(frame.locator("h1")).toHaveText("Home")

  // Every page is reachable: the picker stays inside the header next to the tools, never past them.
  const bar = page.getByTestId("artifact-header")
  const box = await bar.boundingBox()
  const pickerBox = await pagePicker(page).boundingBox()
  if (!box || !pickerBox) throw new Error("The header or the picker is missing")
  expect(pickerBox.x).toBeGreaterThan(box.x)
  expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(box.x + box.width)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await pagePicker(page).click()
  await expect(pageRows(page)).toHaveCount(12)
  const find = page.getByRole("textbox", { name: "Find a page" })
  await expect(find).toBeFocused()
  // Letters go to the field, not to the menu's typeahead, and the list narrows as they come.
  await page.keyboard.type("sign")
  await expect(find).toHaveValue("sign")
  await expect(pageRows(page)).toHaveCount(1)
  await expect(pageRows(page).first()).toHaveText("Sign-in")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menu", { name: "Pages of this artifact" })).toHaveCount(0)
  await expectOpenPage(page, "Sign-in", "10 of 12")
  await expect(frame.locator("h1")).toHaveText("Sign-in")

  // Nothing matches: it says so and Enter opens nothing.
  await pagePicker(page).click()
  await page.getByRole("textbox", { name: "Find a page" }).fill("zzz")
  await expect(page.getByText("No page matches “zzz”")).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menu", { name: "Pages of this artifact" })).toBeVisible()
  // Escape closes the menu and the page stays; the arrows walk the rows from the field.
  await page.getByRole("textbox", { name: "Find a page" }).fill("")
  await page.keyboard.press("ArrowDown")
  await expect(pageRows(page).first()).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expectOpenPage(page, "Usage", "2 of 12")
  await expect(frame.locator("h1")).toHaveText("Usage")
  await pagePicker(page).click()
  await expect(page.getByRole("textbox", { name: "Find a page" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu", { name: "Pages of this artifact" })).toHaveCount(0)
  await expectOpenPage(page, "Usage", "2 of 12")
})
