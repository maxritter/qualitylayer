import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { test as base, expect } from "@playwright/test"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"
import { expectOpenPage, pickPage } from "../helpers/pagePicker.ts"
import { skipTour } from "./fixtures.ts"

const root = new URL("../..", import.meta.url).pathname
const test = base.extend<
  object,
  { app: { base: string; pair: () => Promise<string>; id: string } }
>({
  app: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixture dependency shape
    async ({}, use) => {
      const made = spawnSync("bun", [join(root, "tests/helpers/artifactAppFixture.ts")], {
        cwd: root,
        encoding: "utf8",
        timeout: 120_000,
      })
      if (made.status !== 0) throw new Error(made.stderr || made.stdout)
      const fixture = JSON.parse(made.stdout.trim().split("\n").at(-1) as string) as {
        root: string
        repo: string
        home: string
        env: Record<string, string>
        id: string
      }
      const [project, slug] = fixture.id.split("~")
      const identity = join(fixture.repo, "docs/plans", slug as string, "01-plan.md")
      writeFileSync(identity, readFileSync(identity, "utf8").replace(/^---\n/, "---\nbase: main\n"))
      const artifact = join(
        fixture.repo,
        "docs/plans",
        slug as string,
        "artifacts",
        "settings-page",
      )
      mkdirSync(artifact, { recursive: true })
      for (const [file, title] of [
        ["index.html", "Settings"],
        ["preferences.html", "Preferences"],
      ])
        writeFileSync(
          join(artifact, file as string),
          `<!doctype html><html><head><title>${title}</title><meta name="viewport" content="width=640"><style>body{margin:0;padding:24px;box-sizing:border-box;font:20px/1.5 system-ui}</style></head><body><h1>${title}</h1></body></html>`,
        )
      const sessions = join(
        fixture.home,
        ".qualitylayer",
        "projects",
        project as string,
        "sessions",
      )
      mkdirSync(sessions, { recursive: true })
      const key = createHash("sha256").update("bound-browser-viewer").digest("hex").slice(0, 16)
      writeFileSync(
        join(sessions, `${key}.json`),
        JSON.stringify({ slug, at: Date.now(), source: "workflow" }),
      )
      const port = await new Promise<number>((resolve, reject) => {
        const probe = createServer()
        probe.once("error", reject)
        probe.listen(0, "127.0.0.1", () => {
          const address = probe.address()
          if (!address || typeof address === "string") throw new Error("No fixture port")
          probe.close(() => resolve(address.port))
        })
      })
      const app = await withBuiltAppProcess(
        builtAppBinary(root),
        ["serve", "--port", String(port)],
        fixture,
        async (server, stop) => {
          let stderr = ""
          server.stderr?.on("data", (chunk) => {
            stderr += String(chunk)
          })
          let lock: { pid: number; token: string } | undefined
          for (let attempt = 0; attempt < 200 && !lock; attempt++) {
            try {
              const current = JSON.parse(
                readFileSync(join(fixture.home, ".qualitylayer", "cockpit.lock"), "utf8"),
              )
              if (current.pid === server.pid) lock = current
            } catch {}
            if (!lock) await new Promise((resolve) => setTimeout(resolve, 50))
          }
          if (!lock) throw new Error("Viewing fixture did not start")
          const base = `http://127.0.0.1:${port}`
          const token = lock.token
          const detail = await fetch(`${base}/api/tasks/${encodeURIComponent(fixture.id)}`, {
            headers: { origin: base, "x-qualitylayer-token": token },
          })
          if (!detail.ok) {
            let crash = ""
            try {
              crash = readFileSync(join(fixture.home, ".qualitylayer", "crash.log"), "utf8")
            } catch {}
            throw new Error(`Fixture task is unreadable: ${await detail.text()} ${crash} ${stderr}`)
          }
          return {
            base,
            id: fixture.id,
            stop,
            pair: async () => {
              const response = await fetch(`${base}/api/pair`, {
                method: "POST",
                headers: {
                  origin: base,
                  "x-qualitylayer-token": token,
                  "content-type": "application/json",
                },
                body: "{}",
              })
              if (!response.ok) throw new Error(`Pairing failed: ${response.status}`)
              const { code } = (await response.json()) as { code: string }
              return `${base}/pair/${code}`
            },
          }
        },
      )
      try {
        await use(app)
      } finally {
        await app.stop()
      }
    },
    { scope: "worker", timeout: 180_000 },
  ],
})

test("Plan and Reader sections, artifact navigation and Home publish only their current viewing identity", async ({
  page,
  app,
}, info) => {
  test.setTimeout(90_000)
  const locations: Record<string, unknown>[] = []
  const failures: string[] = []
  page.on("pageerror", (error) => failures.push(error.message))
  // A fresh profile opens the automatic tour at its first visit to Home and reloads the page to do so, which
  // would cut off the clear this test waits for; the test is not about the tour.
  await skipTour(page)
  page.on("response", async (response) => {
    if (!response.url().endsWith("/viewing")) return
    if (!response.ok()) failures.push(`viewing HTTP ${response.status()}`)
    locations.push(response.request().postDataJSON())
  })
  await page.goto(await app.pair())
  const task = `${app.base}/?in=app#/task/${encodeURIComponent(app.id)}`
  await page.goto(`${task}/01-plan.md`)
  await expect(page.getByTestId("task-view")).toBeVisible()
  await page.goto(`${task}/01-plan.md/decisions-made-for-you`)
  await expect(page.getByTestId("doc-reader")).toBeVisible()
  await expect
    .poll(
      () => locations.some((v) => v.doc === "01-plan.md" && v.section === "decisions-made-for-you"),
      { timeout: 15_000 },
    )
    .toBe(true)
  if (info.project.name === "desktop-light") {
    const evidence = join(
      root,
      "..",
      "docs/plans/2026-10-14-agent-native-pattern-adoption/evidence",
    )
    mkdirSync(evidence, { recursive: true })
    for (const width of [1360, 760]) {
      await page.setViewportSize({ width, height: 1000 })
      await expect(page.getByTestId("task-view")).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: join(evidence, `slice-8-${width}.png`) })
    }
  }
  await page.goto(`${task}/${encodeURIComponent("artifacts/incident-alerts.html")}`)
  await expect(page.getByTestId("task-head").getByRole("heading")).toContainText("Incident alerts")
  await expect
    .poll(
      () =>
        locations.some(
          (v) => v.artifact === "incident-alerts" && v.page === "incident-alerts.html",
        ),
      { timeout: 15_000 },
    )
    .toBe(true)
  await page.goto(`${task}/${encodeURIComponent("artifacts/settings-page/index.html")}`)
  await expectOpenPage(page, "Settings", "1 of 2")
  await pickPage(page, "Preferences")
  await expectOpenPage(page, "Preferences", "2 of 2")
  await expect
    .poll(
      () => locations.some((v) => v.artifact === "settings-page" && v.page === "preferences.html"),
      { timeout: 15_000 },
    )
    .toBe(true)
  if (info.project.name === "desktop-light") {
    for (const width of [1360, 760]) {
      await page.setViewportSize({ width, height: 1000 })
      await expect(page.getByTestId("artifact-canvas")).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: info.outputPath(`viewing-artifact-${width}.png`) })
    }
  }
  await page.goto(`${app.base}/?in=app#/`)
  await expect(page.getByTestId("home")).toBeVisible()
  await expect.poll(() => locations.at(-1), { timeout: 15_000 }).toEqual({ clear: true })
  expect(failures).toEqual([])
})
