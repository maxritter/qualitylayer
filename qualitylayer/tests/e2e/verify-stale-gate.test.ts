import { beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { chmod } from "node:fs/promises"
import { join } from "node:path"
import type { Browser } from "@playwright/test"
import { open, readGate } from "../../src/core/gate/gate.ts"
import { gateRevision } from "../../src/core/gate/revision.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { realCtx } from "../../src/ctx.ts"
import type { TaskDetail } from "../../src/server/api.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect as browserExpect } from "../helpers/webExpect.ts"

beforeAll(ensureBuilt)

// The approval after the scripted build took up to 40 s on a Windows runner.
const approvalWait = process.platform === "win32" ? 120_000 : 30_000

test("one App approval accepts the displayed Review through harmless late bookkeeping", async () => {
  const started = performance.now()
  const repo = await tmpRepo()
  let server: Cockpit | undefined
  let browser: Browser | undefined
  try {
    if (process.platform !== "win32") {
      // The App's server takes the login shell's PATH as well, which a terminal does not have.
      repo.env.SHELL = join(repo.root, "login-shell")
      await Bun.write(repo.env.SHELL, `#!/bin/sh\nPATH="$PATH:${repo.root}" exec /bin/sh "$@"\n`)
      await chmod(repo.env.SHELL, 0o755)
    }
    const second = join(realpathSync(repo.root), "second")
    await repo.git(["init", "--quiet", "-b", "main", second])
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
    await repo.git([...identity, "commit", "--quiet", "--allow-empty", "-m", "start"], second)
    const inSecond = async (text: string) => {
      await Bun.write(join(second, "usage.ts"), text)
      await repo.git(["add", "usage.ts"], second)
    }
    await inSecond("export const usage = 1\n")
    const trace = await runAgent(repo, "add a --version flag to the cli", {
      build: true,
      plan: TASK_PLAN.replace("## Done means\n", `- **Repository:** \`${second}\`\n\n$&`),
      gate: (target) => (target === "final" ? "leave" : "approve"),
    })
    console.log(
      `review-stale-gate: scripted build to Review took ${Math.round(performance.now() - started)} ms`,
    )
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error(project.error.message)
    const task = await loadTask(ctx, project.data, trace.taskSlug)
    if (task?.stage !== "verify") throw new Error("Fixture did not reach the final approval")
    // The change in the Plan's second repository is part of what the pass covers: a commit moves no byte
    // of it, a later edit withdraws the pass, and the judged bytes bring it back.
    const mode = () => readVerifyMode(realCtx({ env: repo.env, cwd: repo.repo }), task)
    await repo.git([...identity, "commit", "--quiet", "-m", "usage"], second)
    expect(await mode()).toBe("yours")
    await inSecond("export const usage = 2\n")
    expect(await mode()).toBe("rechecking")
    await inSecond("export const usage = 1\n")
    expect(await mode()).toBe("yours")
    const opened = await open(ctx, task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    server = await startCockpit(repo)
    const path = `/api/tasks/${encodeURIComponent(`${task.repoId}~${task.slug}`)}`
    const read = async () => (await server?.json(path))?.task as TaskDetail
    const before = await read()
    if (!before.gate?.revision) throw new Error("Missing pending source revision")
    const chrome = findChrome()
    if (!chrome) throw new Error("The stale Review browser regression requires Chrome")
    browser = await chromium.launch({ executablePath: chrome, headless: true })
    const page = await browser.newPage()
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.goto(
      await pairedUrl(
        `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(`${task.repoId}~${task.slug}`)}/verify`,
      ),
    )
    const tour = page.getByRole("button", { name: "Skip tour", exact: true })
    try {
      await tour.waitFor({ timeout: 2000 })
      await tour.click()
    } catch {
      /* Returning profiles have no tour. */
    }
    const approve = page.getByRole("button", { name: "Approve result", exact: true }).first()
    await browserExpect(approve).toBeEnabled()
    const review = join(task.dir, "03-verify.md")
    let changed = false
    let posts = 0
    await page.route(`${server.base}${path}/gate`, async (route) => {
      if (!changed && route.request().method() === "POST") {
        changed = true
        await Bun.write(review, `${await Bun.file(review).text()}\nA later Review clarification.\n`)
        await Bun.write(
          join(task.dir, "evidence", "late-bookkeeping.txt"),
          "A late output note; no verdict or source changed.\n",
        )
      }
      if (route.request().method() === "POST") posts++
      await route.continue()
    })
    // The POST answers once the approval has been applied (the closing record, git), and the first
    // attempt of every focused Windows run saw Playwright's 30 s pass with the approval recorded on
    // disk (decision approved, by cockpit) and the answer still on its way. It is given the time the
    // approval takes there.
    const savedReply = page.waitForResponse(
      (response) =>
        response.url() === `${server?.base}${path}/gate` && response.request().method() === "POST",
      { timeout: approvalWait },
    )
    await approve.click()
    // The approval is one POST the page makes after the click. On the Windows nightly it did not come
    // in 30 s on the first attempt and did on the retry; when it does not, say what the page showed.
    const approved = await savedReply.catch(async (error: Error) => {
      const approvals = await page
        .getByRole("button", { name: /approve/i })
        .evaluateAll((nodes) =>
          nodes.map(
            (node) =>
              `${node.textContent?.trim()}${(node as HTMLButtonElement).disabled ? " (disabled)" : ""} in ${node.closest("[data-testid]")?.getAttribute("data-testid")}`,
          ),
        )
        .catch(() => ["unreadable"])
      const dialogs = await page
        .locator("[role=dialog]")
        .allInnerTexts()
        .catch(() => [])
      throw new Error(
        `${error.message}\nApprove buttons: ${approvals.join("; ")}; dialogs: ${dialogs.join(" | ").slice(0, 300) || "none"}; page errors: ${errors.join(" | ") || "none"}; the gate on disk: ${JSON.stringify(await readGate(ctx, task))}`,
        { cause: error },
      )
    })
    expect({ status: approved.status(), body: await approved.text() }).toMatchObject({
      status: 200,
    })
    expect(approved.request().postDataJSON()).toMatchObject({
      gateId: before.gate.id,
      revision: before.gate.revision,
    })
    const decided = await readGate(ctx, task)
    expect(decided?.id).toBe(before.gate.id)
    expect(decided?.revision).toBe(before.gate.revision)
    expect(decided?.decision).toBe("approved")
    expect(decided?.settled).toBe(true)
    expect(await gateRevision(ctx, task, "final")).toBe(before.gate.revision)
    expect((await read()).stage).toBe("shipped")
    expect(posts).toBe(1)
    // The file is written from the records again, and what was shown before the commit there still is.
    expect(await Bun.file(review).text()).not.toContain("not shown")
    await browserExpect(page.getByText(/Read the current Review, then approve again/)).toHaveCount(
      0,
    )
    expect(errors).toEqual([])
  } finally {
    await browser?.close()
    await server?.kill()
    repo.cleanup()
  }
})
