import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { createTask, registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const proof = process.env.QUALITYLAYER_STOPPED_PLANNER_PROOF_DIR

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "the Plan ring stops when the App records that its quiet managed planner has exited",
  async () => {
    const repo = await tmpRepo()
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const resolved = await resolveRepo(ctx)
    if (!resolved.ok) throw new Error(resolved.error.message)
    const project = resolved.data
    await registerProject(ctx, project)
    const title = "Rename the map view"
    const task = await createTask(ctx, project, title, { answers: "app", type: "feature" })
    const id = `${project.id}~${task.slug}`
    const quietAt = Date.now() - 5 * 60_000
    await Bun.write(
      join(task.runtimeDir, "session.json"),
      JSON.stringify({
        agent: "opencode",
        phase: "plan",
        state: "busy",
        since: quietAt,
        heartbeat: quietAt,
        checkout: repo.repo,
      }),
    )
    const server = await startCockpit(repo)
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      await page.goto(
        await pairedUrl(
          `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(id)}`,
        ),
      )
      const welcome = page.locator('[data-testid="blocked"] .foot button')
      const tour = page.locator('[data-testid="tour"] button.skip')
      const row = page.getByTestId("task-item").filter({ hasText: title })
      await webExpect(welcome.or(tour).or(row).first()).toBeVisible()
      if (await welcome.isVisible()) await welcome.click()
      await webExpect(tour.or(row).first()).toBeVisible()
      if (await tour.isVisible()) await tour.click()
      const mark = row.getByRole("img", { name: /^Plan, / })
      const ring = mark.locator(".ql-step-ring-edge")
      await webExpect(mark).toHaveAttribute("data-who", "agent")
      await webExpect(ring).toHaveCSS("animation-name", "ql-step-ring-turn")
      if (proof) {
        await mkdir(proof, { recursive: true })
        await page.screenshot({ path: join(proof, "quiet.png") })
      }

      const run = createRun(ctx.home, {
        agent: "opencode",
        cwd: repo.repo,
        idempotencyKey: "stopped-planner",
        purpose: { kind: "task", phase: "planning", task: id },
        nativeSession: "ses_fixture_planner",
      })
      updateRun(ctx.home, run.id, run.generation, { status: "stopped" })
      const sidebar = page.getByRole("button", { name: /^Show files and feedback/i })
      if (await sidebar.isVisible()) await sidebar.click()
      await webExpect(page.getByTestId("agent-switch-ended")).toContainText("OpenCode stopped")
      if (proof) await page.screenshot({ path: join(proof, "stopped.png") })
      await webExpect(row.getByTestId("task-item-sub")).toHaveText("OpenCode stopped · Continue")
      await webExpect(mark).toHaveAttribute("data-who", "stop")
      await webExpect(ring).toHaveCSS("animation-name", "none")
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await server.kill()
      repo.cleanup()
    }
  },
)
