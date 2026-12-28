// The page of a build while its agent works, in the real App: nobody touches the page, and it says
// what the agent reports. A task is ticked, a step finishes, two steps run at once, the agent stops and
// goes on; what the person closed stays closed through all of it.

import { expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { stoppedSentence } from "../../src/core/run/contracts.ts"
import { armIntent } from "../../src/core/run/intent.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { cardsOfSlices } from "../helpers/fixtures.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"
import { ownedLead } from "../helpers/windowsLead.ts"

const chrome = findChrome()
/** File events arrive in batches. */
const SOON = { timeout: 45_000 }

/** The agent of the build, with its own words, hooks and ticks. */
function agentOf(repo: TmpRepo, session: string, cards: string) {
  const env = {
    CLAUDE_CODE_SESSION_ID: session,
    QUALITYLAYER_SESSION: session,
    QUALITYLAYER_AGENT: "claude-code",
  }
  const hook = async (event: string, more: object = {}) => {
    const input = { session_id: session, cwd: repo.repo, hook_event_name: event, ...more }
    const sent = await repo.run(["hook", "activity"], { env, input: JSON.stringify(input) })
    expect(sent.code).toBe(0)
  }
  return {
    env,
    hook,
    says: async (task: string, words: string) => {
      expect((await repo.run(["progress", words, "--for", task], { env })).json.ok).toBe(true)
      await hook("PostToolUse", {
        tool_name: "Read",
        tool_use_id: randomUUID(),
        tool_input: { file_path: join(repo.repo, "src/main.ts") },
        tool_response: { success: true },
      })
    },
    ticks: async (task: string) => {
      const text = await Bun.file(cards).text()
      expect(text).toContain(`- [ ] ${task} `)
      await Bun.write(cards, text.replace(`- [ ] ${task} `, `- [x] ${task} `))
    },
  }
}

const stepAt = (page: Page, n: number) => page.locator(`[data-slice="${n}"]`)
const status = (page: Page, n: number, is: string) =>
  webExpect(stepAt(page, n)).toHaveAttribute("data-status", is, SOON)

async function openBuild(server: Cockpit, id: string, page: Page) {
  await page.addLocatorHandler(page.locator('[data-testid="tour"] button.skip'), (button) =>
    button.click(),
  )
  const address = `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/checkpoint`
  await page.goto(await pairedUrl(address))
  await webExpect(page.getByTestId("board")).toBeVisible(SOON)
}

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "the page of a build follows its agent by itself",
  async () => {
    const repo = await tmpRepo()
    const session = randomUUID()
    let server: Cockpit | undefined
    const browser = await chromium.launch({ executablePath: chrome ?? undefined, headless: true })
    try {
      const { taskSlug } = await runAgent(repo, "add a --version flag", {
        build: true,
        stopAt: "implement",
        env: { CLAUDE_CODE_SESSION_ID: session, QUALITYLAYER_AGENT: "claude-code" },
      })
      const file = join(repo.repo, "docs/plans", taskSlug, "agents/02-implement.md")
      const agent = agentOf(repo, session, file)
      const cards = cardsOfSlices([
        {},
        { depends: "Slice 1" },
        { depends: "Slice 1" },
        { depends: "Slice 2, Slice 3" },
      ])
      await Bun.write(file, cards)
      server = await startCockpit(repo)
      const { tasks } = await server.json("/api/tasks")
      const id = (tasks as { id: string; slug: string }[]).find((t) => t.slug === taskSlug)?.id
      if (!id) throw new Error("Fixture task not read back")
      await agent.says("T1", "writing the first test")

      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      await openBuild(server, id, page)
      const shots = process.env.QUALITYLAYER_BUILD_SHOTS
      const shot = async (name: string) => {
        if (shots) await page.screenshot({ path: join(shots, `real-${name}.png`) })
      }

      await status(page, 1, "run")
      await webExpect(page.getByTestId("task-line")).toContainText("writing the first test", SOON)
      await webExpect(page.getByTestId("build-pills")).toContainText("0 of 4", SOON)
      await shot("1-first")
      // The panel beside it says where the agent runs; nothing offers to start one as if none were there.
      await page.getByTestId("sidebar-button").click()
      const panel = page.getByTestId("outside-lead")
      await webExpect(panel).toContainText("Building in Claude Code outside the App", SOON)
      const filled = page.locator(".q-task-agent-empty .q-btn.primary")
      await webExpect(filled).toHaveCount(0)
      await agent.says("T1", "running the tests")
      await webExpect(page.getByTestId("task-line")).toContainText("running the tests", SOON)

      // The step is finished, and the two it held run side by side.
      await agent.ticks("T1")
      await agent.says("T2", "building the second")
      await agent.says("T3", "building the third")
      await status(page, 1, "done")
      await status(page, 2, "run")
      await status(page, 3, "run")
      await status(page, 4, "wait")
      await webExpect(stepAt(page, 4)).toContainText("after steps 2, 3")
      await webExpect(page.getByTestId("build-pills")).toContainText("2 running")
      await webExpect(page.getByTestId("task-line")).toHaveCount(2)
      await webExpect(page.getByTestId("interaction-topbar")).toContainText(/2 steps\s*in progress/)
      await shot("2-two")

      // Every step stands open. What the person closed stays closed while the agent goes on.
      await webExpect(stepAt(page, 1)).toHaveAttribute("data-open", "true")
      await stepAt(page, 2).locator(".ib-head").click()
      await stepAt(page, 1).locator(".ib-head").click()
      await agent.says("T3", "checking the third")
      await webExpect(page.getByTestId("task-line")).toHaveText("In workchecking the third", SOON)
      await webExpect(stepAt(page, 1)).toHaveAttribute("data-open", "false")

      await agent.ticks("T3")
      await status(page, 3, "done")
      await agent.hook("SessionEnd", { reason: "other" })
      await webExpect(page.getByTestId("build-stopped")).toContainText("stopped in step 2", SOON)
      await webExpect(page.getByTestId("build-stopped")).toContainText(
        "0 of 1 tasks done · work kept",
      )
      await webExpect(page.getByTestId("build-now")).toHaveCount(0)
      await webExpect(stepAt(page, 2)).toHaveAttribute("data-open", "false")
      await webExpect(panel).toContainText("Claude Code stopped outside the App", SOON)
      await webExpect(filled).toHaveText(["Continue it here"])
      await shot("3-stopped")

      await agent.hook("SessionStart", { source: "resume" })
      await agent.hook("UserPromptSubmit", { prompt: "go on" })
      await agent.says("T2", "going on with the second")
      await webExpect(page.getByTestId("build-stopped")).toHaveCount(0, SOON)
      await status(page, 2, "run")
      await agent.ticks("T2")
      await agent.says("T4", "tidying up")
      await status(page, 4, "run")
      await webExpect(page.getByTestId("build-pills")).toContainText("3 of 4", SOON)
      await shot("4-continued")
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await server?.kill()
      repo.cleanup()
    }
  },
  240_000,
)

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "a build that died on an error in the App says what the agent said",
  async () => {
    const repo = await tmpRepo()
    const session = randomUUID()
    // The agent's own process: the leader of its group, as the App starts one.
    const lead = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      detached: true,
      stdio: "ignore",
    })
    let server: Cockpit | undefined
    const browser = await chromium.launch({ executablePath: chrome ?? undefined, headless: true })
    try {
      const { taskSlug } = await runAgent(repo, "add a --version flag", {
        build: true,
        stopAt: "implement",
        env: { CLAUDE_CODE_SESSION_ID: session, QUALITYLAYER_AGENT: "claude-code" },
      })
      const agent = agentOf(repo, session, "")
      server = await startCockpit(repo)
      const { tasks } = await server.json("/api/tasks")
      const id = (tasks as { id: string; slug: string }[]).find((t) => t.slug === taskSlug)?.id
      if (!id) throw new Error("Fixture task not read back")
      const ctx = realCtx({ env: { ...repo.env, ...agent.env }, cwd: repo.repo })
      const run = createRun(ctx.home, {
        agent: "claude-code",
        cwd: repo.repo,
        idempotencyKey: "build",
        purpose: { kind: "task", task: id },
        nativeSession: session,
      })
      const armed = armIntent(id, session, new Date().toISOString())
      updateRun(ctx.home, run.id, 1, {
        status: "running",
        ...ownedLead(ctx.home, run, "lead", lead.pid),
        task: id,
        intent: armed,
      })
      await agent.says("T1", "writing the first test")
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
      await openBuild(server, id, page)
      await status(page, 1, "run")

      // The words its StopFailure hook leaves on the run (agent-run-intent.test.ts).
      const words = "API Error: Connection closed mid-response"
      const reason = stoppedSentence("claude-code", { kind: "error", words })
      updateRun(ctx.home, run.id, 1, { intent: { ...armed, state: "blocked", reason } })
      await agent.hook("Stop")
      await webExpect(page.getByTestId("build-stopped")).toContainText(
        "work kept · API Error: Connection closed mid-response",
        SOON,
      )
      const shots = process.env.QUALITYLAYER_BUILD_SHOTS
      if (shots) await page.screenshot({ path: join(shots, "real-5-error.png") })
    } finally {
      lead.kill()
      await browser.close()
      await server?.kill()
      repo.cleanup()
    }
  },
  240_000,
)
