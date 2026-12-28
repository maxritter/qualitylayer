import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import type { LaneRow } from "../../src/core/pages/lanes.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { TASK_CARDS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const output = process.env.QUALITYLAYER_CALM_PROOF_DIR
const scaffold = "# Implement\n\n## Slice 1: **1**\n\n- [ ] T1: `T1`\n"
const namedTask = "The binary prints its version"
const namedCards = TASK_CARDS.replace(
  namedTask,
  `${namedTask} from the selected checkout while preserving the saved launch choice and existing command behavior`,
)
let previousFailure = false

async function dismissWelcome(page: Page) {
  const welcome = page.locator('[data-testid="blocked"] .foot button')
  const tour = page.locator('[data-testid="tour"] button.skip')
  await webExpect
    .poll(
      async () =>
        (await welcome.isVisible()) ||
        (await tour.isVisible()) ||
        (await page.getByTestId("task-scroll").isVisible()),
    )
    .toBe(true)
  if (await welcome.isVisible()) await welcome.click()
  if (await tour.isVisible()) await tour.click()
}

async function geometry(page: Page) {
  const clipped = await page.locator('[data-testid="task-scroll"]').evaluate((root) => {
    const bounds = root.getBoundingClientRect()
    return [...root.querySelectorAll("h1, .sq p, .sq button, .ib-title, .tc-title")]
      .filter((node) => (node as HTMLElement).offsetHeight > 0)
      .filter((node) => {
        const box = node.getBoundingClientRect()
        return box.left < bounds.left - 1 || box.right > bounds.right + 1
      })
      .map((node) => node.textContent)
  })
  expect(clipped).toEqual([])
}

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 1024])
    test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
      `compiled calm transitions ${theme} ${width}: approved Plan, initialization, readable board and Verify`,
      async () => {
        if (previousFailure)
          throw new Error(
            "Not run after the first failed transition; inspect its retained evidence",
          )
        const repo = await tmpRepo()
        const trace = await runAgent(repo, "A calm build with a long selected checkout label")
        expect(trace.final.json.stop).toBe("implement")
        const server = await startCockpit(repo)
        const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme: theme,
          permissions: ["clipboard-read", "clipboard-write"],
        })
        const page = await context.newPage()
        page.setDefaultTimeout(45_000)
        const errors: string[] = []
        const captures: string[] = []
        const seen: Record<string, unknown>[] = []
        let active = false
        let stopped = false
        let verification: LaneRow[] | undefined
        let responseCount = 0
        let starts = 0
        const proof = output ? join(output, `${theme}-${width}`) : undefined
        if (proof) await mkdir(proof, { recursive: true })
        page.on("pageerror", (error) => errors.push(error.message))
        page.on("request", (request) => {
          if (request.method() === "POST" && /\/api\/runs(?:\?|$)/.test(request.url())) starts++
        })
        try {
          await server.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
          const tasks = (await server.json("/api/tasks")).tasks as TaskDetail[]
          const task = tasks.find((item) => item.slug === trace.taskSlug)
          if (!task) throw new Error("Missing owned ordinary Plan")
          const path = `/api/tasks/${encodeURIComponent(task.id)}`
          const folder = join(repo.repo, "docs", "plans", trace.taskSlug)
          const cards = join(folder, "agents", "02-implement.md")
          const person = join(folder, "02-implement.md")
          const verifyFile = join(folder, "03-verify.md")
          await page.route(`**${path}`, async (route) => {
            // A page that moves on or closes takes its open requests with it; there is nobody to answer.
            const response = await route.fetch().catch(() => null)
            const body = await response?.json().catch(() => null)
            if (!response || !body) return route.abort().catch(() => {})
            const current = body.task as TaskDetail
            // After 15 s an approval no agent took shows Wake agent first; this is about Start build.
            delete current.pendingWake
            if (active) {
              current.live = {
                progress: null,
                needs: [],
                refusal: null,
                question: null,
                ...current.live,
                signals: {
                  agent: "claude-code",
                  process: stopped ? "gone" : "alive",
                  hook: { at: Date.now(), event: "PreToolUse", words: "Synthetic fixture work" },
                  tool: null,
                  transcript: null,
                  cli: null,
                  question: null,
                  end: null,
                  agents: [],
                },
              }
            }
            const lanes = verification
            if (lanes !== undefined) {
              current.verifyLanes = lanes
              current.checkProgress = []
              current.helpers = []
            }
            responseCount++
            seen.push({
              stage: current.stage,
              action: current.action,
              outside: current.outside,
              markers: current.pages?.map((entry) => ({
                step: entry.step,
                problems: entry.problems,
              })),
              slices: current.timeline?.slices.map((slice) => ({
                title: slice.title,
                tasks: slice.tasks.map((card) => card.title),
              })),
              verification: current.verifyLanes,
            })
            await route.fulfill({ response, json: body }).catch(() => {})
          })
          const capture = async (name: string) => {
            await geometry(page)
            if (proof) {
              const image = `${name}.png`
              await page.screenshot({ path: join(proof, image) })
              captures.push(image)
            }
          }
          const update = async (write: () => Promise<unknown>) => {
            const before = responseCount
            await write()
            await webExpect.poll(() => responseCount).toBeGreaterThan(before)
            await page.evaluate(
              () =>
                new Promise<void>((resolve) =>
                  requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                ),
            )
          }
          await page.goto(
            await pairedUrl(
              `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
            ),
          )
          await dismissWelcome(page)
          await page
            .locator('nav[aria-label="The task’s steps"] button[data-step="implement"]')
            .click()
          const quiet = page.getByTestId("step-quiet")
          await webExpect(quiet).toContainText("Implementation hasn’t started")
          await webExpect(
            page.getByRole("heading", { name: "Implementation hasn’t started", exact: true }),
          ).toHaveCount(1)
          await webExpect(
            page
              .locator('[data-testid="task-scroll"]')
              .getByRole("heading", { name: "Start the build", exact: true }),
          ).toHaveCount(0)
          expect(((await server.json(path)).task as TaskDetail).gate?.decision).toBe("approved")
          await capture("approved-unstarted")
          // "Start build" beside the task's name opens the Start the build dialog (#293).
          const bannerStart = page
            .getByTestId("task-ask")
            .getByRole("button", { name: "Start build", exact: true })
          await webExpect(bannerStart).toBeVisible()
          await bannerStart.click()
          const buildDialog = page.getByRole("dialog", { name: "Start the build" })
          await webExpect(buildDialog).toBeVisible()
          await webExpect(buildDialog.getByTestId("implement-start")).toBeVisible()
          expect(starts).toBe(0)
          await buildDialog.getByRole("button", { name: "Cancel", exact: true }).click()
          await webExpect(buildDialog).toHaveCount(0)

          // Focusing and pressing Enter on "Start the build" in the Implement quiet body also opens the dialog.
          const cta = quiet.getByRole("button", { name: "Start the build", exact: true })
          await cta.focus()
          await page.keyboard.press("Enter")
          await webExpect(buildDialog).toBeVisible()
          await webExpect(buildDialog.getByTestId("implement-start")).toBeVisible()
          expect(starts).toBe(0)
          await buildDialog.getByRole("button", { name: "Cancel", exact: true }).click()
          await webExpect(buildDialog).toHaveCount(0)
          active = true
          expect((await repo.run(["build", "start", "--task", trace.taskSlug])).json.ok).toBe(true)
          await update(() => Bun.write(cards, scaffold))
          await webExpect(page.getByTestId("stage-list-empty")).toBeVisible()
          await webExpect(page.getByTestId("board")).toHaveCount(0)
          await capture("initial-scaffold")
          await update(() => Bun.write(cards, namedCards))
          const list = page.getByTestId("board")
          await webExpect(list).toContainText(namedTask)
          await capture("named-board")
          const filesTab = page.getByRole("tab", { name: "Files", exact: true })
          if (!(await filesTab.isVisible())) await page.getByTestId("sidebar-button").click()
          await filesTab.click()
          await page
            .getByTestId("files-tab")
            .getByRole("button", { name: "Implement 02-implement.md", exact: true })
            .click()
          await webExpect(page.getByTestId("document-workspace")).toHaveAttribute(
            "data-full-size",
            "true",
          )
          await webExpect(page.getByTestId("doc-reader")).toBeVisible()
          await capture("started-full-document")
          if (
            await page
              .locator('[data-testid="sidebar-button"][aria-label="Hide the agent and files"]')
              .isVisible()
          )
            await page.getByTestId("sidebar-button").click()
          await page
            .locator('nav[aria-label="The task’s steps"] button[data-step="implement"]')
            .click()
          await webExpect(list.getByTestId("slice").first()).toBeVisible()
          const closed = list.locator('button.ib-head[aria-expanded="false"]')
          while ((await closed.count()) > 0) await closed.first().click()
          await webExpect(list).toContainText(namedTask)
          await capture("named-board-expanded")
          const workingDocument = await Bun.file(person).text()
          // A low window, so a short list scrolls too: a held refresh must not move the page.
          await page.setViewportSize({ width, height: 420 })
          await page.getByTestId("task-scroll").evaluate((root) => {
            root.scrollTop = 120
          })
          expect(
            await page.getByTestId("task-scroll").evaluate((root) => root.scrollTop),
          ).toBeGreaterThan(0)
          // What the person reads stands still, whatever is drawn above it.
          const read = () =>
            list
              .getByTestId("slice")
              .last()
              .evaluate((row) => Math.round(row.getBoundingClientRect().top))
          const before = await read()
          stopped = true
          await update(async () => {
            await Bun.write(person, "# Implement\n\n<!-- ql:slices -->\n")
            await Bun.write(cards, scaffold)
          })
          await webExpect(list).toContainText(namedTask)
          await webExpect(list.locator('[data-state="building"]')).toHaveCount(0)
          await webExpect(page.getByTestId("interaction-agent-turn")).toHaveCount(0)
          // The line that says it stopped has come in above the list by now.
          await webExpect(page.getByTestId("build-stopped")).toHaveCount(1)
          expect(await read()).toBe(before)
          await page.setViewportSize({ width, height: 900 })
          await capture("retained-board-stopped")
          stopped = false
          await Bun.write(cards, namedCards)
          await Bun.write(person, workingDocument)
          // The live App can receive the stage change before runAgent returns.
          verification = []
          const built = await runAgent(repo, "", { build: true, stopAt: "verify" })
          expect(built.final.json.ok).toBe(true)
          expect(((await server.json(path)).task as TaskDetail).stage).toBe("verify")
          await page.goto(`${server.base}/#/task/${encodeURIComponent(task.id)}/verify`)
          await dismissWelcome(page)
          await webExpect(page.getByTestId("stage-list-empty")).toBeVisible()
          await capture("verify-initial")
          verification = [
            { id: "checks", who: "QualityLayer", state: "done", result: "Fixture checks pass" },
          ]
          await update(() => Bun.write(verifyFile, "# Verify\n\n## Checks\n\nRecorded checks.\n"))
          await webExpect(page.getByTestId("stage-list")).toContainText("Fixture checks pass")
          await capture("verify-board")
          verification = [
            {
              id: "checks",
              who: "QualityLayer",
              state: "running",
              result: "Fixture check running",
            },
          ]
          await update(() => Bun.write(verifyFile, "# Verify\n\n## Checks\n\nRunning check.\n"))
          await webExpect(
            page.locator('[data-testid="stage-item"][data-state="working"]'),
          ).toHaveCount(1)
          stopped = true
          await update(() =>
            Bun.write(verifyFile, "# Verify\n\n<!-- ql:checks -->\nPartial stopped refresh\n"),
          )
          await webExpect(
            page.locator('[data-testid="stage-item"][data-state="working"]'),
          ).toHaveCount(0)
          await webExpect(page.getByTestId("stage-list")).toContainText("Project checks")
          await capture("verify-stopped-retained")
          expect(errors).toEqual([])
          expect(starts).toBe(0)
          if (proof)
            await Bun.write(
              join(proof, "result.json"),
              JSON.stringify(
                {
                  theme,
                  width,
                  errors,
                  starts,
                  captures,
                  scroll,
                  seen,
                  mode: "Actual compiled App with real CLI-approved Plan, build start and files; synthetic live signals and Verify lane API fixture; no native provider ran",
                },
                null,
                2,
              ),
            )
        } catch (error) {
          previousFailure = true
          if (proof) {
            await Bun.write(
              join(proof, "failure.json"),
              JSON.stringify(
                {
                  error: String(error),
                  errors,
                  starts,
                  seen,
                  url: page.url(),
                  buttons: await page
                    .getByRole("button")
                    .allTextContents()
                    .catch(() => []),
                },
                null,
                2,
              ),
            )
            await Bun.write(
              join(proof, "failure.html"),
              await page.content().catch(() => "Page closed"),
            )
            await page.screenshot({ path: join(proof, "failure.png") }).catch(() => {})
          }
          throw error
        } finally {
          await page.unrouteAll({ behavior: "ignoreErrors" })
          await browser.close()
          await server.kill()
          repo.cleanup()
        }
      },
    )
