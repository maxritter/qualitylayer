import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import AxeBuilder from "@axe-core/playwright"
import { test as base, expect, type Page } from "@playwright/test"
import { commentHere, startEdit } from "../helpers/artifactView.ts"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"

type ArtifactApp = {
  base: string
  pair: () => Promise<string>
  id: string
  stop: () => Promise<void>
}
const root = new URL("../..", import.meta.url).pathname
async function artifactTool(page: Page, name: string) {
  const item = page.getByRole("menuitem", { name, exact: true })
  // The bar is drawn again when the artifact arrives, which closes a menu opened before that.
  await expect(async () => {
    await page.getByTestId("task-more").click()
    await expect(item).toBeVisible({ timeout: 1000 })
  }).toPass()
  await item.click()
}
const test = base.extend<object, { artifactApp: ArtifactApp }>({
  artifactApp: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright inspects the fixture parameter shape
    async ({}, use) => {
      const binary = builtAppBinary(root)
      const made = spawnSync("bun", [join(root, "tests/helpers/artifactAppFixture.ts")], {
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
          if (!lock) throw new Error("Artifact App server did not become ready")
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
          return { base: address, pair, id: fixture.id, stop }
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

test("CLI-created artifact supports native UI duplicate, rename, source/history and delete", async ({
  page,
  artifactApp,
}, info) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(await artifactApp.pair())
  await page.goto(
    `${artifactApp.base}/?in=app#/task/${encodeURIComponent(artifactApp.id)}/${encodeURIComponent("artifacts/incident-alerts.html")}`,
  )
  const title = page.getByTestId("task-head").getByRole("heading")
  await expect(title).toContainText("Incident alerts")
  await artifactTool(page, "Source and history")
  const manager = page.getByTestId("artifact-manager")
  const suffix = info.project.name.replaceAll(/[^a-z0-9-]/g, "-")
  const copy = `incident-copy-${suffix}`
  const renamed = `incident-renamed-${suffix}`
  await manager.getByRole("textbox", { name: "New artifact name", exact: true }).fill(copy)
  await manager.getByRole("button", { name: "Duplicate", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(copy))
  await artifactTool(page, "Source and history")
  await manager.getByRole("textbox", { name: "New artifact name", exact: true }).fill(renamed)
  await manager.getByRole("button", { name: "Rename", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(renamed))
  await artifactTool(page, "Source and history")
  await manager.getByRole("textbox", { name: "Title", exact: true }).fill("Updated incident alerts")
  await manager.getByRole("button", { name: "Save artifact details", exact: true }).click()
  await expect(title).toContainText("Updated incident alerts")
  await manager.getByRole("radio", { name: "Source" }).click()
  const source = manager.getByRole("textbox", { name: "HTML source", exact: true })
  await source.fill(
    (await source.inputValue()).replaceAll("Updated incident alerts", "Revised incident alerts"),
  )
  await manager.getByRole("button", { name: "Save artifact source", exact: true }).click()
  await expect(title).toContainText("Revised incident alerts")
  await manager.getByRole("radio", { name: "History" }).click()
  await manager.getByTestId("artifact-restore").first().click()
  await expect(title).toContainText("Updated incident alerts")
  await manager.getByRole("radio", { name: "Details" }).click()
  await manager.getByRole("button", { name: "Delete…", exact: true }).click()
  await manager
    .getByRole("group", { name: "Delete this artifact", exact: true })
    .getByRole("button", { name: "Delete", exact: true })
    .click()
  await expect(manager).toHaveCount(0)
  await expect(page).not.toHaveURL(new RegExp(renamed))
  expect(errors).toEqual([])
  await info.attach("artifact-crud-result", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
})

test("canvas focus returns to an artifact and a click while editing opens the comment field there", async ({
  page,
  artifactApp,
}, info) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(await artifactApp.pair())
  await page.goto(
    `${artifactApp.base}/?in=app#/task/${encodeURIComponent(artifactApp.id)}/${encodeURIComponent("artifacts/incident-alerts.html")}`,
  )
  await artifactTool(page, "Compare artboards")
  await expect(page.getByTestId("artifact-workspace")).toBeVisible()
  await page.getByRole("searchbox", { name: "Find artifacts", exact: true }).fill("Incident alerts")
  await expect(page.locator(".dc-board")).toHaveCount(1)
  await page.getByRole("button", { name: "Fit canvas", exact: true }).click()
  await page.getByRole("button", { name: "Focus Incident alerts", exact: true }).click()
  await expect(page.getByTestId("artifact-workspace")).toHaveCount(0)
  await startEdit(page)
  const heading = page
    .frameLocator("iframe.dg-frame")
    .getByRole("heading", { name: "Incident alerts", exact: true })
  await expect(heading).toBeVisible()
  await heading.click()
  await commentHere(page)
  const field = page.getByTestId("quick-ask")
  await expect(field).toBeVisible()
  await field.getByRole("textbox").fill(`Keep this heading concise (${info.project.name})`)
  await expect(field.getByRole("textbox")).toBeFocused()
  expect(errors).toEqual([])
  await info.attach("artifact-spot-comment", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
})

test("artifact toolbar reflows after Canvas and sidebar changes without losing hit targets", async ({
  page,
  artifactApp,
}, info) => {
  await page.goto(await artifactApp.pair())
  await page.goto(
    `${artifactApp.base}/?in=app#/task/${encodeURIComponent(artifactApp.id)}/${encodeURIComponent("artifacts/incident-alerts.html")}`,
  )
  await artifactTool(page, "Compare artboards")
  await page.getByRole("button", { name: "Back to artifact", exact: true }).click()
  const show = page.getByRole("button", { name: /Show the agent and files$/ })
  if (await show.count()) await show.click()
  await expect(page.locator(".rs-side")).toBeVisible()
  const outside = await page.locator(".tb-bars").evaluate((bar) => {
    const bounds = bar.getBoundingClientRect()
    return [...bar.querySelectorAll("button")].flatMap((button) => {
      // The ruler that measures the steps is never on the screen.
      if (button.closest("[inert]")) return []
      const rect = button.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return rect.right > bounds.right + 1 || rect.left < bounds.left - 1 || !button.contains(hit)
        ? [button.getAttribute("aria-label") || button.textContent?.trim()]
        : []
    })
  })
  expect(outside).toEqual([])
  // The frame refits to the canvas after the sidebar opens; wait for that, not for a fixed time.
  await expect
    .poll(() =>
      page.locator(".dg-cvs").evaluate((canvas) => {
        const rendered = canvas.querySelector("iframe")?.getBoundingClientRect().width ?? 0
        return rendered > 0 && rendered <= canvas.clientWidth + 1
      }),
    )
    .toBe(true)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1)
  const result = await new AxeBuilder({ page })
    .include(".tb-bars")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(result.passes.length).toBeGreaterThan(0)
  expect(result.violations).toEqual([])
  await info.attach("artifact-toolbar-axe", {
    body: JSON.stringify(result),
    contentType: "application/json",
  })
  await info.attach("artifact-toolbar-sidebar", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
})

test("artifact edits and renamed alternatives preserve the original Plan return", async ({
  page,
  artifactApp,
}, info) => {
  await page.goto(await artifactApp.pair())
  await page.goto(
    `${artifactApp.base}/?in=app#/task/${encodeURIComponent(artifactApp.id)}/01-plan.md`,
  )
  const original = page
    .getByRole("region", { name: "Artifacts", exact: true })
    .getByRole("button")
    .filter({ has: page.getByText("incident-alerts", { exact: true }) })
  await expect(page.getByRole("button", { name: /(Show|Hide) the agent and files$/ })).toBeVisible()
  const show = page.getByRole("button", { name: /Show the agent and files$/ })
  if (await show.count()) await show.click()
  await page.getByRole("tab", { name: /^Files/ }).click()
  await expect(page.getByRole("tab", { name: /^Files/ })).toHaveAttribute("aria-selected", "true")
  await expect(original).toHaveCount(1)
  await original.click()
  await artifactTool(page, "Source and history")
  const manager = page.getByTestId("artifact-manager")
  await manager
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Incident alerts return check")
  await manager.getByRole("button", { name: "Save artifact details", exact: true }).click()
  await expect(page.getByTestId("task-head").getByRole("heading")).toContainText(
    "Incident alerts return check",
  )
  const copy = `return-copy-${info.project.name}`
  const renamed = `return-renamed-${info.project.name}`
  await manager.getByRole("textbox", { name: "New artifact name", exact: true }).fill(copy)
  await manager.getByRole("button", { name: "Duplicate", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(copy))
  await artifactTool(page, "Source and history")
  await manager.getByRole("textbox", { name: "New artifact name", exact: true }).fill(renamed)
  await manager.getByRole("button", { name: "Rename", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(renamed))
  // The task's one header row carries the way back.
  await page.getByRole("button", { name: /^Back to / }).click()
  await expect(page).toHaveURL(/01-plan\.md$/)
  await expect(page.getByTestId("artifact-page")).toHaveCount(0)
})
