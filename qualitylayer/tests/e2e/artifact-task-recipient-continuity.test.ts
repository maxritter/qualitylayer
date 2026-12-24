import { expect, test } from "bun:test"
import { join } from "node:path"
import { keepApprovedPlan } from "../../src/core/gate/approved-plan.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { connectHost, listRuns, readRun, updateRun } from "../../src/core/run/registry.ts"
import { createTask } from "../../src/core/task/store.ts"
import { touchSession } from "../../src/core/task/store-session.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect as browserExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const html =
  '<!doctype html><title>Booking</title><main id="booking" data-screen-label="Booking"><h1>Booking</h1><p>Choose a time.</p><button id="target">Continue</button></main>'

test.skipIf(!chrome)(
  "artifact and task drafts survive a confirmed task ownership handover without replay",
  async () => {
    const fixture = await tmpRepo()
    const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw Error(repo.error.message)
    const task = await createTask(ctx, repo.data, "Task-owned booking", { type: "feature" })
    const id = `${repo.data.id}~${task.slug}`
    const projectFile = "docs/artifacts/standalone.html"
    const taskFile = "artifacts/builder-editor.html"
    await seedPlanWithArtifact(fixture, task.slug)
    await Bun.write(join(fixture.repo, projectFile), html)
    await Bun.write(join(task.dir, taskFile), html)
    await keepApprovedPlan(ctx, task)
    const retained = join(task.runtimeDir, "plan-approved.md")
    const approvedPlan = await Bun.file(retained).text()
    fixture.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(fixture.root)
    fixture.env.QUALITYLAYER_CLAUDE_BIN = fakePtyAgent(fixture.root, "claude")
    fixture.env.QL_FAKE_EVENTS = join(fixture.root, "owner-events.jsonl")
    const server = await startCockpit(fixture)
    const browser = await chromium.launch({ executablePath: chrome ?? undefined })
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
    page.setDefaultTimeout(45_000)
    const cookie =
      (await server.api("/api/session", { method: "POST" })).headers
        .get("set-cookie")
        ?.split(";")[0] ?? ""
    let taskRun: { id: string; generation: number } | undefined
    let replacementRun: { id: string; generation: number } | undefined
    async function app(hash: string) {
      await page.goto(await pairedUrl(`${server.base}/?token=${server.token}&in=app#/${hash}`))
      const blocked = page.locator("[data-testid=blocked] .foot button")
      if (await blocked.isVisible()) await blocked.click()
    }
    const control = (name: string) => page.getByRole("button", { name, exact: true })
    const artifact = `artifact/${repo.data.id}/${encodeURIComponent(projectFile)}`
    const quick = page.getByTestId("quick-ask")
    try {
      const owner = await server.api("/api/agent-runs", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({
          agent: "codex",
          purpose: { kind: "task", task: id, phase: "planning" },
          idempotencyKey: "recipient-continuity-owner",
        }),
      })
      if (!owner.ok) throw Error(await owner.text())
      taskRun = (await owner.json()) as { id: string; generation: number }
      const expected = taskRun
      await browserExpect.poll(() => readRun(ctx.home, expected.id)?.status).toBe("running")
      updateRun(ctx.home, expected.id, expected.generation, { nativeSession: "synthetic-native" })
      const ownerCtx = realCtx({
        env: { ...fixture.env, CODEX_THREAD_ID: "synthetic-native" },
        cwd: fixture.repo,
      })
      await touchSession(ownerCtx, task, "codex")
      const first = readRun(ctx.home, expected.id)
      await app("settings/models")
      const defaultAgent = page.getByRole("combobox", {
        name: "Agent for new standalone artifacts",
        exact: true,
      })
      await defaultAgent.click()
      await page.getByRole("option", { name: "Codex", exact: true }).click()
      await app(artifact)
      const chip = page.getByTestId("artifact-agent-chip")
      await browserExpect(chip).toContainText("Codex")
      await control("Choose artifact agent").click()
      await page.getByRole("combobox", { name: "Artifact agent: agent", exact: true }).click()
      await page.getByRole("option", { name: "Claude Code", exact: true }).click()
      await page.keyboard.press("Escape")
      await browserExpect(chip).toContainText("Claude Code")
      await control("Feedback").click()
      const frame = page.frameLocator('iframe[data-testid="artifact-page-frame"]')
      await browserExpect(frame.locator("#target:focus")).toBeVisible()
      await page.keyboard.press("Enter")
      await browserExpect(
        quick.getByRole("button", { name: "Start Claude Code and send" }),
      ).toBeVisible()
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
      await chip.click()
      const textbox = page
        .getByRole("textbox", { name: "What would you like to change?", exact: true })
        .first()
      await textbox.fill("Keep this standalone request with Booking.")
      await page.getByRole("tab", { name: "Files", exact: true }).click()
      await page.evaluate(
        (hash) => {
          window.location.hash = hash
        },
        `/task/${encodeURIComponent(id)}/${encodeURIComponent(taskFile)}`,
      )
      const taskFrame = page.frameLocator('iframe[data-testid="artifact-page-frame"]')
      await browserExpect(taskFrame.locator("#target")).toBeVisible()
      await control("Feedback").click()
      await taskFrame.locator("#target").click()
      await browserExpect(quick.getByRole("button", { name: "Send to Codex" })).toBeVisible()
      await page.keyboard.press("Escape")
      await page.evaluate((hash) => {
        window.location.hash = hash
      }, `/${artifact}`)
      await browserExpect(chip).toContainText("Claude Code")
      await chip.click()
      await browserExpect(textbox).toHaveValue("Keep this standalone request with Booking.")
      expect(readRun(ctx.home, expected.id)).toMatchObject({
        generation: first?.generation,
        nativeSession: first?.nativeSession,
        agent: "codex",
        purpose: { kind: "task", task: id },
      })

      await page.evaluate(
        (hash) => {
          window.location.hash = hash
        },
        `/task/${encodeURIComponent(id)}/${encodeURIComponent(taskFile)}`,
      )
      await page.getByRole("radio", { name: /^Variations/ }).click()
      await browserExpect(control("Follow agent")).toHaveAttribute("aria-pressed", "false")
      await control("Follow agent").click()
      await browserExpect(control("Stop following")).toHaveAttribute("aria-pressed", "true")
      await control("Ask for a change").click()
      const unsent = "Keep the current task's question here while I move the canvas."
      await quick.getByRole("textbox").fill(unsent)
      await page.locator(".av-stage").dispatchEvent("wheel", { deltaX: 120, deltaY: 0 })
      await browserExpect(control("Follow agent")).toBeVisible()
      await browserExpect(quick.getByRole("textbox")).toHaveValue(unsent)
      await page.keyboard.press("Escape")
      await control("Create variation").click()
      await browserExpect(page.locator(".av-scene")).toHaveCount(2)
      const base = `/api/tasks/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(taskFile)}`
      const comment = await page.request.post(`${server.base}${base}/comments`, {
        headers: { origin: server.base },
        data: {
          remark: "Keep the confirmation anchored to the booking screen.",
          spot: { x: 65, y: 30, section: "booking" },
        },
      })
      expect(await comment.json()).toMatchObject({
        ok: true,
        comment: { spot: { x: 65, y: 30, section: "booking" } },
      })
      const interrupted = await server.api(`/api/agent-runs/${expected.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "interrupt", generation: expected.generation }),
      })
      expect(interrupted.status).toBe(200)
      expect(await interrupted.json()).toMatchObject({
        id: expected.id,
        generation: expected.generation,
      })
      await browserExpect(page.locator(".av-scene")).toHaveCount(2)
      expect(await Bun.file(retained).text()).toBe(approvedPlan)
      expect(await Bun.file(join(task.dir, taskFile)).text()).toBe(html)

      await control("Ask for a change").click()
      await quick.getByRole("textbox").fill("Recover this when the task owner reconnects.")
      const deliveries: string[] = []
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().endsWith("/canvas-request"))
          deliveries.push(request.url())
      })
      const saveProof = async (name: string) => {
        const dir = process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR
        if (dir) await page.screenshot({ path: join(dir, name) })
      }
      const editChips = quick.getByRole("group", { name: "Canvas targets and references" })
      const targetNames = await editChips.innerText()
      expect(targetNames).toContain("Variation")
      await control("Show the sidebar").click()
      const terminal = page.getByRole("tab", { name: "Terminal", exact: true })
      if (await terminal.isVisible()) await terminal.click()
      const terminalInput = page.getByRole("textbox", { name: "Terminal input", exact: true })
      await terminalInput.press("Enter")
      await browserExpect(page.getByText(/^READY RUN:/).first()).toBeVisible()
      const ownerHost = await connectHost(ctx.home, expected.id)
      try {
        ownerHost.send({ type: "input", data: Buffer.from("\r!turn\r") })
      } finally {
        ownerHost.close()
      }
      await browserExpect
        .poll(async () => {
          const events = await Bun.file(fixture.env.QL_FAKE_EVENTS as string).text()
          return events.includes('"event":"UserPromptSubmit"')
        })
        .toBe(true)
      const switchAgent = control("Continue in another agent")
      await switchAgent.click()
      const handover = page.getByRole("dialog", {
        name: "Stop and continue in another agent",
        exact: true,
      })
      await browserExpect(handover).toContainText("Stop its session before a replacement starts")
      await saveProof("canvas-handover-before-confirmation.png")
      await handover.getByRole("button", { name: "Cancel", exact: true }).click()
      expect(readRun(ctx.home, expected.id)?.status).toBe("running")
      expect(listRuns(ctx.home).filter(({ id }) => id !== expected.id)).toHaveLength(0)
      await browserExpect(quick.getByRole("textbox")).toHaveValue(
        "Recover this when the task owner reconnects.",
      )
      await browserExpect(editChips).toHaveText(targetNames)

      await switchAgent.click()
      await handover.getByRole("button", { name: "Stop & continue with Claude Code" }).click()
      await browserExpect
        .poll(() => listRuns(ctx.home).find((run) => run.agent === "claude-code")?.status, {
          timeout: 45_000,
        })
        .toBe("running")
      replacementRun = listRuns(ctx.home).find((run) => run.agent === "claude-code")
      if (!replacementRun) throw Error("No replacement task session")
      const stopped = readRun(ctx.home, expected.id)
      const incoming = readRun(ctx.home, replacementRun.id)
      expect(stopped).toMatchObject({
        status: "stopped",
        cleanup: { complete: true },
        nativeSession: first?.nativeSession,
      })
      expect(incoming).toMatchObject({ status: "running", purpose: { kind: "task", task: id } })
      expect(Date.parse(incoming?.startedAt ?? "")).toBeGreaterThanOrEqual(
        Date.parse(stopped?.stoppedAt ?? ""),
      )
      expect(incoming?.canvasPending).toBeUndefined()
      expect(incoming?.canvasAssignment).toBeUndefined()
      expect(deliveries).toEqual([])
      await browserExpect(quick.getByRole("textbox")).toHaveValue(
        "Recover this when the task owner reconnects.",
      )
      await browserExpect(editChips).toHaveText(targetNames)
      await saveProof("canvas-handover-preserved-draft.png")
      const denied = await fixture.run(
        [
          "artifact",
          "canvas",
          "builder-editor",
          "--operation",
          JSON.stringify({ kind: "move", frames: ["main"], expected: "0", dx: 120, dy: 80 }),
        ],
        { env: { QUALITYLAYER_TASK: task.slug, QUALITYLAYER_RUN: replacementRun.id } },
      )
      expect(denied.json.ok).toBe(false)
      await browserExpect(quick.getByRole("textbox")).toHaveValue(
        "Recover this when the task owner reconnects.",
      )
      expect(readRun(ctx.home, expected.id)).toMatchObject({
        generation: expected.generation,
        nativeSession: first?.nativeSession,
      })
    } finally {
      await browser.close()
      if (replacementRun)
        await server.api(`/api/agent-runs/${replacementRun.id}/control`, {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({ action: "stop", generation: replacementRun.generation }),
        })
      if (taskRun)
        await server.api(`/api/agent-runs/${taskRun.id}/control`, {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({ action: "stop", generation: taskRun.generation }),
        })
      await server.stop()
      fixture.cleanup()
    }
  },
)
