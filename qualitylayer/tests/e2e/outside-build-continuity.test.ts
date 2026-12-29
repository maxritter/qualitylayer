// Actual compiled App clicks and QL CLI transport with a synthetic outside planner identity.
// No native coding model or compact command runs; this does not prove provider conversation continuity.
import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

let producerReadinessFailed = false
const chrome = findChrome()
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"))

for (const compact of [false, true])
  test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
    `outside approved build ${compact ? "compact" : "keep"}: actual App and owned CLI keep the gate/session route`,
    async () => {
      if (producerReadinessFailed)
        throw new Error(
          "Not run after the first producer mismatch; Root must inspect retained evidence",
        )
      const repo = await tmpRepo()
      const session = randomUUID()
      const identity = {
        QUALITYLAYER_SESSION: session,
        CLAUDE_CODE_SESSION_ID: session,
        QUALITYLAYER_AGENT: "claude-code",
      }
      const title = `Outside continuity ${compact ? "compact" : "keep"}`
      const trace = await runAgent(repo, title, {
        gate: leaveAtPlan,
        answers: "app",
        env: identity,
      })
      expect(trace.final.json.left).toBe(true)
      // A headless CI worker has no native planner ancestor. Deliver the outside session's hook.
      const hook = await repo.run(["hook", "prompt"], {
        env: identity,
        input: JSON.stringify({
          session_id: session,
          hook_event_name: "UserPromptSubmit",
          cwd: repo.repo,
          prompt: "Continue planning",
        }),
      })
      expect(hook.code).toBe(0)
      const server = await startCockpit(repo)
      const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      })
      const page = await context.newPage()
      const errors: string[] = []
      let tourSkipped = false
      page.on("pageerror", (error) => errors.push(error.message))
      const root = process.env.QUALITYLAYER_OUTSIDE_BUILD_PROOF_DIR
      const proof = root ? join(root, compact ? "compact" : "keep") : undefined
      if (proof) await mkdir(proof, { recursive: true })
      let waiter: ReturnType<typeof Bun.spawn> | undefined
      let observe: (() => Promise<unknown>) | undefined
      const evidence: Record<string, unknown> = {
        syntheticPlannerIdentity: true,
        nativeProviderOrCompactionRun: false,
        compact,
        session,
      }
      try {
        const tasks = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
        const task = tasks.find((item) => item.slug === trace.taskSlug)
        if (!task) throw new Error("The owned outside Plan fixture is missing")
        const route = `/api/tasks/${encodeURIComponent(task.id)}`
        const detail = async () =>
          (await server.json(route)).task as {
            stage: string
            action: string
            outside?: { phase: string; waiting?: boolean; session?: string }
            start?: { where: string; route: boolean; compact?: boolean }
          }
        const ctx = realCtx({ env: repo.env, cwd: repo.repo })
        const project = await resolveRepo(ctx)
        if (!project.ok) throw new Error(project.error.message)
        const stored = await loadTask(ctx, project.data, trace.taskSlug)
        if (!stored) throw new Error("The owned outside task record is missing")
        const runtime = stored.runtimeDir
        observe = async () => {
          const current = (await server.json(route)).task as Record<string, unknown> & {
            pages?: { step: string; name: string; exists: boolean; body: string }[]
          }
          return {
            task: {
              id: current.id,
              stage: current.stage,
              action: current.action,
              start: current.start,
              outside: current.outside,
              gate: current.gate,
              pages: current.pages?.map((p) => ({
                step: p.step,
                name: p.name,
                exists: p.exists,
                bodyCharacters: p.body.length,
              })),
            },
            dom: await page.evaluate(() => ({
              routeHash: location.hash,
              selectedStep: document
                .querySelector('[data-testid=task-steps] nav [aria-current="step"]')
                ?.getAttribute("data-step"),
              documentFullSize: document
                .querySelector('[data-testid="document-workspace"]')
                ?.getAttribute("data-full-size"),
              workspaceHtml: document.querySelector('[data-testid="task-scroll"]')?.innerHTML,
              homeHtml: document.querySelector('[data-testid="home"]')?.innerHTML,
            })),
          }
        }
        const gateBefore = read(join(runtime, "gate.json"))
        expect(gateBefore.session).toBe(session)
        expect(gateBefore.decision).toBe("pending")
        await webExpect
          .poll(async () => (await detail()).outside)
          .toMatchObject({
            phase: "planning",
            waiting: true,
          })
        await page.goto(
          await pairedUrl(
            `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
          ),
        )
        for (let i = 0; i < 50; i++) {
          const skip = page.locator('[data-testid="tour"] button.skip')
          const welcome = page.locator('[data-testid="blocked"] .foot button')
          if (await skip.isVisible()) {
            await skip.click()
            tourSkipped = true
          }
          if (await welcome.isVisible()) await welcome.click()
          if (await page.getByTestId("plan-review-actions").isVisible()) break
          await page.waitForTimeout(100)
        }
        const primary = page.getByRole("button", {
          name: "Approve Plan",
          exact: true,
        })
        await webExpect(primary).toBeEnabled()
        expect(read(join(runtime, "gate.json")).decision).toBe("pending")
        evidence.waiterBeforeClick = { gatePending: true }
        const response = page.waitForResponse(
          (r) => r.url().endsWith(`${route}/build-here`) && r.request().method() === "POST",
        )
        if (!compact) await primary.click()
        else {
          await page.getByRole("button", { name: "Ways to build", exact: true }).click()
          await page.getByRole("menuitem", { name: /^Build here, from the Plan/ }).click()
        }
        const approved = await response
        expect(approved.status()).toBe(200)
        const posted = approved.request().postDataJSON()
        expect(posted.gateId).toBe(gateBefore.id)
        expect(posted.compact === true).toBe(compact)
        const start = read(join(runtime, "start.json"))
        expect(start).toMatchObject({
          where: "here",
          session: keyOf(session),
          gate: gateBefore.id,
        })
        expect(start.compact === true).toBe(compact)
        expect(read(join(runtime, "gate.json")).decision).toBe("approved")
        expect(existsSync(join(runtime, "build-lead.json"))).toBe(false)
        evidence.uiApproval = { status: approved.status(), gate: gateBefore.id, posted, start }

        const conversation = page.getByRole("tab", { name: CONVERSATION_TAB })
        if (!(await page.getByTestId("right-sidebar").isVisible()))
          await page.getByTestId("sidebar-button").click()
        if (await conversation.isVisible()) await conversation.click()
        const approvedStatus = page.locator(
          '[data-testid="outside-lead"]:visible, [data-testid="task-agent-builds-next"]:visible',
        )
        await webExpect(approvedStatus).toContainText(
          compact ? "Approved · build here, from the Plan" : "Approved · keeping this conversation",
        )
        if (proof) await page.screenshot({ path: join(proof, "approved-conversation.png") })

        const consumed = await repo.run(["next", "--task", trace.taskSlug], { env: identity })
        expect(consumed.code).toBe(0)
        expect(consumed.json.ok).toBe(true)
        evidence.waiter = { code: consumed.code, stdout: consumed.json }
        expect(read(join(runtime, "gate.json")).settled).toBe(true)
        expect(existsSync(join(runtime, "build-lead.json"))).toBe(false)
        await webExpect.poll(async () => (await detail()).action).toBe("implement")
        const suffix = compact
          ? "building in Claude Code"
          : "Claude Code builds it next, in its own window"
        await page.goto(`${server.base}/#/task/${encodeURIComponent(task.id)}`)
        await page
          .locator('nav[aria-label="The task’s steps"] button[data-step="implement"]')
          .click()
        evidence.beforeWaitingDisplay = await observe()
        const waiting = page.getByTestId("implement-builds-next")
        await webExpect(waiting.getByRole("heading", { name: "Ready to build" })).toBeVisible()
        await webExpect(waiting).toContainText(/Plan approved(?: \d{2}:\d{2})?/)
        await webExpect(waiting).toContainText(
          compact ? "Building directly in Claude Code." : "The same conversation will build it.",
        )
        await waiting.getByRole("button", { name: "Read the Plan" }).click()
        await webExpect(page.locator('[data-step="plan"][data-testid="step-page"]')).toBeVisible()
        await page
          .locator('nav[aria-label="The task’s steps"] button[data-step="implement"]')
          .click()
        await context.grantPermissions(["clipboard-read", "clipboard-write"])
        const alternatives = waiting
          .locator(".q-disc-sum")
          .filter({ hasText: "Other ways to build" })
        await alternatives.focus()
        await page.keyboard.press("Enter")
        await webExpect(waiting).toContainText("Another session or agent")
        const prompt = await waiting.locator("code").innerText()
        await waiting.getByRole("button", { name: "Copy" }).click()
        await webExpect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(prompt)
        if (proof) await page.screenshot({ path: join(proof, "implement-alternates.png") })
        if (
          await page
            .locator('[data-testid="sidebar-button"][aria-label="Hide the agent and files"]')
            .isVisible()
        )
          await page.getByTestId("sidebar-button").click()
        await alternatives.click()
        await webExpect(waiting.getByRole("button", { name: "Copy" })).toBeHidden()
        await webExpect(page.getByTestId("implement-start")).toHaveCount(0)
        const sidebar = page.getByTestId("task-item").filter({ hasText: title })
        await webExpect(sidebar).toContainText(suffix)
        if (proof) await page.screenshot({ path: join(proof, "implement-and-sidebar.png") })
        await page.goto(`${server.base}/#/`)
        // The tour starts only from "Show me around", never by itself on the first open.
        const home = page.getByTestId("home")
        const welcome = page.locator('[data-testid="blocked"] .foot button')
        await webExpect
          .poll(async () => (await home.isVisible()) || (await welcome.isVisible()))
          .toBe(true)
        const welcomed = await welcome.isVisible()
        if (welcomed) await welcome.click()
        await webExpect(home).toBeVisible()
        await webExpect(page.getByTestId("tour")).toHaveCount(0)
        evidence.homeEntry = {
          tourSkipped,
          welcomeClicked: welcomed,
          routeHash: new URL(page.url()).hash,
        }
        const listedHome = (await server.json("/api/tasks")).tasks as {
          id: string
          stage: string
          action: string
          start?: unknown
        }[]
        const homeTask = listedHome.find((t) => t.id === task.id)
        evidence.homeSummary = homeTask && {
          id: homeTask.id,
          stage: homeTask.stage,
          action: homeTask.action,
          start: homeTask.start,
        }
        await webExpect(
          page.locator(`.hf-task[data-task-id=${JSON.stringify(task.id)}]`),
        ).toContainText(suffix)
        if (proof) await page.screenshot({ path: join(proof, "home.png") })
        expect(existsSync(join(runtime, "build-lead.json"))).toBe(false)

        // Explicit synthetic continuation, after proving neither approval variant starts work itself.
        const claimed = await repo.run(["task", "takeover", trace.taskSlug], {
          env: identity,
        })
        expect(claimed.code).toBe(0)
        expect(claimed.json.ok).toBe(true)
        expect(read(join(runtime, "build-lead.json")).session).toBe(keyOf(session))
        expect(read(join(runtime, "start.json")).session).toBe(keyOf(session))
        await webExpect.poll(async () => (await detail()).outside?.phase).toBe("building")
        await page.goto(`${server.base}/#/task/${encodeURIComponent(task.id)}`)
        if (!(await page.getByTestId("right-sidebar").isVisible()))
          await page.getByTestId("sidebar-button").click()
        if (await conversation.isVisible()) await conversation.click()
        await webExpect(page.getByTestId("outside-lead")).toContainText("outside the App")
        await webExpect(page.getByTestId("implement-builds-next")).toHaveCount(0)
        evidence.afterExplicitClaim = await observe()
        await webExpect(page.getByTestId("implement-start")).toHaveCount(0)
        if (proof) await page.screenshot({ path: join(proof, "explicit-outside-build.png") })
        expect(((await server.json("/api/agent-runs")).runs as unknown[]).length).toBe(0)
        evidence.explicitClaim = {
          code: claimed.code,
          session: read(join(runtime, "build-lead.json")).session,
        }
        expect(errors).toEqual([])
        evidence.status = "passed"
      } catch (cause) {
        producerReadinessFailed = true
        evidence.status = "failed"
        evidence.error = String(cause)
        if (observe)
          evidence.failureSnapshot = await observe().catch((error) => ({
            captureError: String(error),
          }))
        if (proof) await page.screenshot({ path: join(proof, "failure.png") })
        throw cause
      } finally {
        evidence.pageErrors = errors
        if (proof) await Bun.write(join(proof, "RESULT.json"), JSON.stringify(evidence, null, 2))
        if (waiter?.exitCode === null) {
          waiter.kill()
          await waiter.exited
        }
        await browser.close()
        await server.kill()
        repo.cleanup()
      }
    },
  )
