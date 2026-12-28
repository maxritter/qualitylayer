// A Plan whose agent works in the person's own terminal, in the real App against the real server: what they
// write beside a passage or on the drawn page is kept for that agent, in their words and at its place; what
// they changed on the page is there when they come back; and a build they start in the App shows its session.

import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { mkdir } from "node:fs/promises"
import { delimiter, join } from "node:path"
import type { Page } from "@playwright/test"
import { readComments } from "../../src/core/gate/comments.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { listRuns } from "../../src/core/run/registry-state.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { loadTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { openFact } from "../helpers/task-facts.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { stopWakeSession } from "../helpers/wakeSession.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const shots = process.env.QUALITYLAYER_DOCS_SHOTS

const section = (n: number) =>
  `<section><h2>Section ${n}</h2><p id="p${n}">Paragraph ${n}, plain words.</p><div style="height:420px"></div></section>`
const PAGE = `<!doctype html>
<html><head><title>Plan</title></head><body><main>
  <h1>Print the version</h1>
  ${[1, 2, 3, 4, 5, 6].map(section).join("\n  ")}
  <section data-ql-proof></section>
</main></body></html>
`

/** Claude Code as far as its first question: it asks for the folder and waits. */
const STAND_IN = `if (process.argv.includes("--version")) { console.log("2.4.0 (Claude Code)"); process.exit(0) }
process.stdout.write("TRUST? Press Enter\\r\\n"); process.stdin.resume(); setInterval(() => {}, 1000)`

async function world() {
  await ensureBuilt()
  const repo = await tmpRepo()
  const session = randomUUID()
  const identity = {
    QUALITYLAYER_SESSION: session,
    CLAUDE_CODE_SESSION_ID: session,
    QUALITYLAYER_AGENT: "claude-code",
  }
  const trace = await runAgent(repo, "Print the version", {
    gate: leaveAtPlan,
    answers: "terminal",
    env: identity,
  })
  const bin = join(repo.root, "bin")
  await mkdir(bin, { recursive: true })
  fakeExecutable(bin, "claude", STAND_IN)
  repo.env.PATH = `${bin}${delimiter}${repo.env.PATH ?? process.env.PATH ?? ""}`
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await loadTask(ctx, ref.data, trace.taskSlug)
  if (task === null)
    throw new Error(`The task is missing: ${JSON.stringify(trace.final.json).slice(0, 900)}`)
  // The agent runs in a terminal; the person decides in the App.
  await patchReadme(ctx, task, { approvals: "app" })
  // The agent that asks owns the step; a scripted one is no process QualityLayer could find.
  await ctx.fs.atomicWrite(
    join(task.runtimeDir, "live", "owner.json"),
    JSON.stringify({ key: keyOf(session), at: Date.now() }),
  )
  const server = await startCockpit(repo)
  const url = `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(`${ref.data.id}~${task.slug}`)}/01-plan.md`
  return {
    task,
    url,
    /** The comments on the task, in the person's words. */
    said: async () => (await readComments(ctx, task)).map((comment) => comment.remark),
    /** What the agent reads at its next call. */
    next: () => repo.run(["next", "--task", trace.taskSlug], { env: identity }),
    close: async () => {
      await server.stop()
      for (const { id } of listRuns(ctx.home)) await stopWakeSession(ctx, id)
      repo.cleanup()
    },
  }
}

const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}

/** Selects a line of the Plan with the mouse: the field for a remark on it. */
async function select(page: Page, line: string) {
  const box = await page.getByTestId("stop-document").getByText(line).boundingBox()
  if (box === null) throw new Error(`"${line}" is not on the page`)
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 1, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 200, y, { steps: 5 })
  await page.mouse.up()
  return page.getByTestId("quick-ask").getByRole("textbox")
}

async function remark(page: Page, line: string, words: string) {
  const field = await select(page, line)
  await field.fill(words)
  await field.press("Enter")
}

/** The real App at the Plan in a browser; `run` drives it as the person does. */
async function atPlan(run: (page: Page, at: Awaited<ReturnType<typeof world>>) => Promise<void>) {
  const at = await world()
  const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    await page.goto(await pairedUrl(at.url))
    await webExpect(page.getByTestId("plan-review-actions")).toBeVisible()
    await run(page, at)
    expect(errors).toEqual([])
  } catch (cause) {
    await shot(page, "outside-failed")
    throw cause
  } finally {
    await browser.close()
    await at.close()
  }
}

/** The agent's page for the Plan, drawn while the person looks. */
async function drawn(page: Page, dir: string) {
  const file = join(dir, "artifacts", "page-plan.html")
  await mkdir(join(dir, "artifacts"), { recursive: true })
  await Bun.write(file, PAGE)
  await page.reload()
  const frame = page.getByTestId("stop-page").frameLocator("iframe").first()
  await webExpect(frame.locator("h1")).toBeVisible({ timeout: 45_000 })
  return { file, frame }
}

const inApp = test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")

inApp(
  "two remarks on the Plan's text are kept for the agent, which reads them at its next call",
  () =>
    atPlan(async (page, at) => {
      // The second is written while the first is on its way.
      await remark(page, "Users cannot tell which build", "FIRST remark")
      await remark(page, "The CLI has no way to print", "SECOND remark")
      await webExpect.poll(at.said, { timeout: 20_000 }).toEqual(["FIRST remark", "SECOND remark"])
      await webExpect(page.getByTestId("quick-ask-status")).toContainText("Queued")
      await webExpect(page.getByTestId("quick-ask")).toHaveCount(0)
      await shot(page, "outside-plain-plan")
      const read = (await at.next()).stdout
      for (const words of ["Users cannot tell", "FIRST remark", "The CLI has no", "SECOND remark"])
        expect(read).toContain(words)

      // Escape closes the menu that opened over a field first, then the field.
      const field = await select(page, "The CLI has no way to print")
      await webExpect(field).toBeVisible()
      await page.getByRole("button", { name: "Ways to build", exact: true }).click()
      const menu = page.getByRole("menuitem", { name: /^Another session or agent/ })
      await webExpect(menu).toBeVisible()
      await page.keyboard.press("Escape")
      await webExpect(menu).toHaveCount(0)
      await webExpect(field).toBeVisible()
      await page.keyboard.press("Escape")
      await webExpect(field).toHaveCount(0)
    }),
)

inApp("a comment on the drawn Plan reads back in the person's words, at its own place", () =>
  atPlan(async (page, at) => {
    const { frame } = await drawn(page, at.task.dir)
    await frame.locator("#p1").click({ clickCount: 3 })
    await page.getByTestId("artifact-feedback-chip").click()
    const field = page.getByTestId("quick-ask").getByRole("textbox")
    await field.fill("Name the npm build here too")
    await field.press("Enter")
    await webExpect.poll(at.said, { timeout: 20_000 }).toEqual(["Name the npm build here too"])
    const lines = await openFact(page, "stop-comments")
    await webExpect(lines.locator("li")).toContainText("Paragraph 1, plain words.")
    await webExpect(lines.locator("li")).not.toContainText("How we prove it")
    await shot(page, "outside-drawn-comment")
  }),
)

inApp("words typed on the Plan's page are there for a person who left at once and came back", () =>
  atPlan(async (page, at) => {
    const { file, frame } = await drawn(page, at.task.dir)
    await page.getByTestId("stop-edit").click()
    const low = frame.locator("#p6")
    await webExpect(low).toHaveAttribute("data-ql-text", "")
    // The page may still scroll there; a click then lands beside the words.
    await webExpect(async () => {
      await low.click()
      await webExpect(frame.locator("#p6[data-ql-chosen]")).toHaveCount(1, { timeout: 500 })
    }).toPass()
    // The save is answered after they are back: a busy machine takes its time.
    await page.route("**/*page-plan.html/edit", async (route) => {
      const answer = await route.fetch()
      await Bun.sleep(3_000)
      await route.fulfill({ response: answer }).catch(() => undefined)
    })
    await page.keyboard.type("NAV2 ")
    await page.getByRole("button", { name: /^Home/ }).first().click({ delay: 60 })
    await webExpect.poll(() => Bun.file(file).text()).toContain("NAV2")
    await page.goBack()
    await webExpect(frame.locator("#p6")).toContainText("NAV2", { timeout: 20_000 })
    await webExpect(page.locator(".stop-newer")).toHaveCount(0)
  }),
)

inApp("a build started in the App shows its session, whose first question waits there", () =>
  atPlan(async (page) => {
    await page.getByRole("button", { name: "Ways to build", exact: true }).click()
    await page.getByRole("menuitem", { name: /^Another session or agent/ }).click()
    const start = page.getByTestId("implement-start")
    await start.getByText("In the App", { exact: true }).click()
    await shot(page, "outside-start")
    const approve = start.getByRole("button", { name: /^(Approve & start|Try again)/ })
    // The server is away for a moment: the dialog says so, once and in the App's words.
    const away = "**/api/tasks/*/gate"
    await page.route(away, (route) => route.abort())
    await approve.click()
    await webExpect(page.getByText("The App cannot reach QualityLayer")).toHaveCount(1)
    await webExpect(page.getByText("Failed to fetch")).toHaveCount(0)
    await shot(page, "outside-away")
    await page.unroute(away)
    await approve.click()
    const terminal = page.getByRole("tab", { name: "Terminal", exact: true })
    await webExpect(terminal).toHaveAttribute("aria-selected", "true", { timeout: 30_000 })
    await shot(page, "outside-started")
  }),
)
