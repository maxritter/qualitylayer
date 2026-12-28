import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { test as nativeTest } from "@playwright/test"
import { TOUR_CONTENT_REVISION } from "../../src/ui/tour/session.ts"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"
import { expect, openNavigation } from "./fixtures.ts"

nativeTest(
  "a zero-task native start derives App answers and the default view from its launch location",
  async ({ page, request }) => {
    const root = fileURLToPath(new URL("../..", import.meta.url))
    const prepared = spawnSync("bun", [join(root, "tests/helpers/answers-app-fixture.ts")], {
      cwd: root,
      env: process.env,
      encoding: "utf8",
      timeout: 20_000,
    })
    if (prepared.status !== 0) throw new Error(prepared.stderr || prepared.stdout)
    const fixture = JSON.parse(prepared.stdout.trim().split("\n").at(-1) as string) as {
      root: string
      repo: string
      home: string
      env: Record<string, string>
    }
    await withBuiltAppProcess(
      builtAppBinary(root),
      ["serve", "--port", "0"],
      fixture,
      async (server, stop) => {
        try {
          let lock: { pid: number; port: number; token: string } | undefined
          await expect
            .poll(() => {
              try {
                const found = JSON.parse(
                  readFileSync(join(fixture.home, ".qualitylayer/cockpit.lock"), "utf8"),
                )
                if (found.pid === server.pid) lock = found
              } catch {}
              return lock?.port
            })
            .toBeGreaterThan(0)
          if (!lock) throw new Error("The isolated App server did not publish its address")
          const base = `http://127.0.0.1:${lock.port}`
          const paired = await request.post(`${base}/api/pair`, {
            headers: { "x-qualitylayer-token": lock.token, origin: base },
            data: {},
          })
          expect(paired.ok()).toBe(true)
          const { code } = await paired.json()
          await page.addInitScript((revision) => {
            sessionStorage.setItem("ql-stay-in-browser", "1")
            // This page is not about the first-run tour: a profile that has seen it opens Home without it.
            localStorage.setItem("ql-tour-content-revision-v1", revision)
          }, TOUR_CONTENT_REVISION)
          await page.goto(`${base}/pair/${code}?in=browser#/settings/workflow`)
          await expect(page.getByRole("radiogroup", { name: "Where you answer" })).toHaveCount(0)
          const before = await page.request.get(`${base}/api/tasks`)
          expect((await before.json()).tasks).toHaveLength(0)
          await page.evaluate(() => {
            window.location.hash = "#/"
          })
          await openNavigation(page)
          await page.getByTestId("sidebar").getByTestId("new-task-button").click()
          await page.getByRole("menuitem", { name: /^Task/ }).click()
          const card = page.getByTestId("new-task")
          await card.getByTestId("new-task-field").fill("My first App-answer task")
          await expect(card.getByRole("radiogroup", { name: "New task: answer in" })).toHaveCount(0)
          // The card starts on no project; the one registered project is chosen like any other.
          await card.getByRole("combobox", { name: "Project / folder", exact: true }).click()
          const projects = page.getByRole("option")
          await expect(projects).toHaveCount(1)
          await projects.click()
          const started = page.waitForResponse(
            (response) =>
              response.url() === `${base}/api/agent-runs` && response.request().method() === "POST",
          )
          await card.getByRole("button", { name: "Start planning", exact: true }).click()
          const response = await started
          expect(response.ok()).toBe(true)
          const run = await response.json()
          expect(run.task).toEqual(expect.any(String))
          // The card names no view: the session opens in the person's Default view (Settings ›
          // Agents), which is the terminal this fixture starts on.
          const sent = response.request().postDataJSON().settings
          expect(sent).toMatchObject({ answers: "app" })
          expect(sent).not.toHaveProperty("agentView")
          expect(run.settings).toMatchObject({ answers: "app", agentView: "terminal" })
          const detail = await page.request.get(`${base}/api/tasks/${encodeURIComponent(run.task)}`)
          expect((await detail.json()).task).toMatchObject({
            answers: "app",
            stage: "plan",
          })
        } finally {
          await stop()
        }
      },
    )
  },
)
