import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { test as base, expect } from "@playwright/test"
import { zoomIn } from "../helpers/artifactView.ts"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"

const root = new URL("../..", import.meta.url).pathname
const test = base.extend<
  object,
  { app: { base: string; pair: () => Promise<string>; id: string } }
>({
  app: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixture dependency shape
    async ({}, use) => {
      const fixture = spawnSync("bun", [join(root, "tests/helpers/artifactScrollFixture.ts")], {
        cwd: root,
        encoding: "utf8",
        timeout: 120000,
      })
      if (fixture.status !== 0) throw new Error(fixture.stderr || fixture.stdout)
      const fleet = JSON.parse(fixture.stdout.trim().split("\n").at(-1) as string) as {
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
          if (!address || typeof address === "string") throw new Error("No fixture port")
          probe.close(() => resolve(address.port))
        })
      })
      let stop: (() => Promise<void>) | undefined
      try {
        const app = await withBuiltAppProcess(
          builtAppBinary(root),
          ["serve", "--port", String(port)],
          fleet,
          async (server, cleanup) => {
            stop = cleanup
            let lock: { pid: number; token: string } | undefined
            for (let n = 0; n < 100 && !lock; n++) {
              try {
                const read = JSON.parse(
                  readFileSync(join(fleet.home, ".qualitylayer/cockpit.lock"), "utf8"),
                )
                if (read.pid === server.pid) lock = read
              } catch {}
              if (!lock) await new Promise((resolve) => setTimeout(resolve, 50))
            }
            if (!lock) throw new Error("Artifact fixture server did not start")
            const address = `http://127.0.0.1:${port}`
            const token = lock.token
            return {
              base: address,
              id: fleet.id,
              pair: async () => {
                const response = await fetch(`${address}/api/pair`, {
                  method: "POST",
                  headers: {
                    origin: address,
                    "x-qualitylayer-token": token,
                    "content-type": "application/json",
                  },
                  body: "{}",
                })
                if (!response.ok) throw new Error(`Pairing failed: ${response.status}`)
                const code = ((await response.json()) as { code: string }).code
                return `${address}/pair/${code}`
              },
            }
          },
        )
        await use(app)
      } finally {
        await stop?.()
      }
    },
    { scope: "worker", timeout: 180000 },
  ],
})

test("long and wide artifacts scroll from inside the sandbox, keep nested controls native and return to the Plan", async ({
  page,
  app,
}, info) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(await app.pair())
  await page.goto(`${app.base}/?in=app#/task/${encodeURIComponent(app.id)}/01-plan.md`)
  await expect(page.getByRole("button", { name: /(Show|Hide) the agent and files$/ })).toBeVisible()
  const show = page.getByRole("button", { name: /Show the agent and files$/ })
  if (await show.count()) await show.click()
  await page.getByRole("tab", { name: /^Files/ }).click()
  await expect(page.getByRole("tab", { name: /^Files/ })).toHaveAttribute("aria-selected", "true")
  const artifact = page
    .getByRole("region", { name: "Artifacts", exact: true })
    .getByRole("button")
    .filter({ has: page.getByText("long-artifact", { exact: true }) })
  await artifact.click()
  await expect(page.getByRole("button", { name: "Back to the Plan", exact: true })).toBeVisible()
  const canvas = page.getByTestId("artifact-canvas")
  const frame = page.frameLocator('iframe[data-testid="artifact-page-frame"]')
  // Full Chrome can aim FrameLocator.click at the scaled iframe itself; verify the real child hover.
  const clickInArtifact = async (name: string) => {
    const link = frame.getByRole("link", { name, exact: true })
    await expect
      .poll(async () => {
        const box = await page.getByTestId("artifact-page-frame").boundingBox()
        if (!box) return false
        const point = await link.evaluate((node) => {
          const r = node.getBoundingClientRect()
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
        })
        const scale = Number(await canvas.getAttribute("data-scale"))
        await page.mouse.move(box.x + point.x * scale, box.y + point.y * scale)
        return link.evaluate((node) => node.matches(":hover"))
      })
      .toBe(true)
    await page.mouse.down()
    await page.mouse.up()
  }
  await expect(frame.getByRole("heading", { name: "Long artifact top", exact: true })).toBeVisible()
  await expect
    .poll(() => canvas.evaluate((node) => node.scrollHeight - node.clientHeight))
    .toBeGreaterThan(100)
  const route = page.url()
  const navigations: string[] = []
  const navigation = (request: import("@playwright/test").Request) => {
    if (request.isNavigationRequest()) navigations.push(request.url())
  }
  page.on("request", navigation)
  await clickInArtifact("Jump to final control")
  await expect.poll(() => canvas.evaluate((node) => node.scrollTop)).toBeGreaterThan(100)
  await expect(frame.getByRole("button", { name: "Final control", exact: true })).toBeInViewport()
  // The side panel is still closing while a link is followed: a width that changes the fit scale after the
  // jump keeps the same place of the page in view.
  const size = page.viewportSize()
  if (!size) throw new Error("No viewport")
  await page.setViewportSize({ width: size.width + 200, height: size.height })
  await expect(frame.getByRole("button", { name: "Final control", exact: true })).toBeInViewport()
  await page.setViewportSize(size)
  await expect(frame.getByRole("button", { name: "Final control", exact: true })).toBeInViewport()
  expect(page.url()).toBe(route)
  expect(navigations).toEqual([])
  await clickInArtifact("Back to top")
  await expect.poll(() => canvas.evaluate((node) => node.scrollTop)).toBe(0)
  await expect.poll(() => canvas.evaluate((node) => node.scrollLeft)).toBe(0)
  await expect(
    frame.getByRole("heading", { name: "Long artifact top", exact: true }),
  ).toBeInViewport()
  page.off("request", navigation)
  const overPage = async () => {
    const box = await page.getByTestId("artifact-page-frame").boundingBox()
    const scale = Number(await canvas.getAttribute("data-scale"))
    if (!box) throw new Error("Artifact frame is not drawn")
    await page.mouse.move(box.x + 40 * scale, box.y + 100 * scale)
    await expect
      .poll(() => frame.locator("main").evaluate((node) => node.matches(":hover")))
      .toBe(true)
  }
  await overPage()
  await page.mouse.wheel(0, 500)
  await expect.poll(() => canvas.evaluate((node) => node.scrollTop)).toBeGreaterThan(100)
  await canvas.focus()
  await page.keyboard.press("Home")
  await expect.poll(() => canvas.evaluate((node) => node.scrollTop)).toBe(0)
  const notes = frame.getByRole("textbox", { name: "Nested notes", exact: true })
  const noteRect = await notes.evaluate((node) => {
    const r = node.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  const frameRect = await page.getByTestId("artifact-page-frame").boundingBox()
  if (!frameRect) throw new Error("Artifact frame is not drawn")
  const noteScale = Number(await canvas.getAttribute("data-scale"))
  await page.mouse.move(frameRect.x + noteRect.x * noteScale, frameRect.y + noteRect.y * noteScale)
  await expect.poll(() => notes.evaluate((node) => node.matches(":hover"))).toBe(true)
  await page.mouse.wheel(0, 100)
  await expect.poll(() => notes.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  expect(await canvas.evaluate((node) => node.scrollTop)).toBe(0)
  await overPage()
  await page.mouse.down()
  await page.mouse.up()
  await page.keyboard.press("PageDown")
  await expect.poll(() => canvas.evaluate((node) => node.scrollTop)).toBeGreaterThan(100)
  await canvas.focus()
  await page.keyboard.press("Home")
  for (let n = 0; n < 8 && Number(await canvas.getAttribute("data-scale")) < 1; n++) {
    await zoomIn(page)
  }
  await expect(canvas).toHaveAttribute("data-scale", "1")
  await overPage()
  await page.mouse.wheel(600, 0)
  await expect.poll(() => canvas.evaluate((node) => node.scrollLeft)).toBeGreaterThan(100)
  await expect(page.locator('iframe[data-testid="artifact-page-frame"]')).toHaveAttribute(
    "sandbox",
    "allow-scripts",
  )
  const bar = page.getByTestId("interaction-topbar")
  const geometry = await bar.evaluate((node) => {
    const r = node.getBoundingClientRect()
    return [...node.querySelectorAll("button")].every((button) => {
      // The ruler that measures the steps is never on the screen.
      if (button.closest("[inert]")) return true
      const b = button.getBoundingClientRect()
      return (
        b.width === 0 ||
        (b.left >= r.left - 1 &&
          b.right <= r.right + 1 &&
          b.top >= r.top - 1 &&
          b.bottom <= r.bottom + 1)
      )
    })
  })
  expect(geometry).toBe(true)
  await expect(page.getByTestId("artifact-jump")).toHaveCount(0)
  await info.attach("artifact-scroll-toolbar", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await page.getByRole("button", { name: "Back to the Plan", exact: true }).click()
  await expect(page).toHaveURL(/01-plan\.md$/)
  await expect(canvas).toHaveCount(0)
  expect(errors).toEqual([])
})
