// A person changes the Plan's page on the page itself, in the real App against the real server: the words
// land in the file and nothing else moves, the running planner is told each text before and after, and
// only the version they made can be approved. Then the page is fixed.

import { expect, test } from "bun:test"
import { mkdir, realpath } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Page } from "@playwright/test"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { readComments } from "../../src/core/gate/comments.ts"
import { open } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask, registerProject } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { routeHash } from "../../src/ui/hooks-route-hash.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { openFact } from "../helpers/task-facts.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import {
  recordingAgent,
  startWakeSession,
  stopWakeSession,
  typedText,
  until,
} from "../helpers/wakeSession.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const shots = process.env.QUALITYLAYER_DOCS_SHOTS

const PAGE = `<!doctype html>
<html><head><title>Plan</title><style>html,body{overscroll-behavior:contain}body{font:16px/1.5 system-ui;margin:0;padding:24px}td{padding:8px}main{min-height:1600px}</style></head>
<body><main>
  <h1>Print the version</h1>
  <p class="lead">Every <strong>release</strong> says which one it is &amp; exits.</p>
  <table><tbody><tr><td>Today</td><td>Nothing</td></tr></tbody></table>
  <section data-ql-proof></section>
</main></body></html>
`

const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

type Stop = { factory: "standard" | "bugfix"; stop: "plan" | "reproduce" }

async function atStop({ factory, stop }: Stop) {
  await ensureBuilt()
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: await realpath(repo.repo) })
  const ref = value(await resolveRepo(ctx))
  await registerProject(ctx, ref)
  const started = value(
    await startTaskCmd(ctx, ["Add a version flag", "--factory", `ql/${factory}`, "--app"]),
  ) as { task: string }
  const load = async () => {
    const task = await loadTask(ctx, ref, started.task)
    if (task === null) throw new Error("Missing task")
    return task
  }
  const task = await load()
  const page = `artifacts/page-${stop}.html`
  const file = join(task.dir, page)
  await mkdir(dirname(file), { recursive: true })
  await Bun.write(file, PAGE)
  if (stop === "plan") {
    const plan = join(task.dir, "01-plan.md")
    await Bun.write(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
    await Bun.write(join(task.dir, "agents/01-plan.md"), TASK_PLAN_AGENTS)
    value(await open(ctx, task, "01-plan.md"))
  } else {
    const run = await readTaskFactoryRun(ctx, task.runtimeDir)
    value(await factoryCmd(ctx, ["complete", "--attempt", String(run?.executingAttemptId)]))
  }
  const id = `${ref.id}~${task.slug}`
  const typed = join(repo.root, "typed.txt")
  const planner = await startWakeSession(repo, ctx, recordingAgent(repo.root, typed), {
    id,
    runtimeDir: task.runtimeDir,
  })
  const server = await startCockpit(repo)
  const hash = routeHash({
    view: "task",
    id,
    doc: stop === "plan" ? "01-plan.md" : `stage:${stop}`,
    ...(stop === "plan" ? {} : { stageId: stop }),
  })
  const route = `/api/tasks/${encodeURIComponent(id)}`
  const version = async () =>
    (await server.json(`${route}/artifacts/${encodeURIComponent(page)}/edit`)).revision
  const close = async () => {
    await server.stop()
    await stopWakeSession(ctx, planner.id)
    repo.cleanup()
  }
  return { ctx, load, file, typed, server, hash, route, version, close }
}

type AtStop = Awaited<ReturnType<typeof atStop>>

/** The real App in a browser, with the stop's page drawn. */
async function openApp(at: AtStop) {
  const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(await pairedUrl(`${at.server.base}/?token=${at.server.token}&in=app${at.hash}`))
  const frame = page.getByTestId("stop-page").frameLocator("iframe").first()
  await webExpect(frame.locator("h1")).toBeVisible()
  return { browser, page, frame, errors }
}

const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}

/** Puts words at the end of a text on the page and keeps them. */
async function type(page: Page, selector: string, words: string) {
  const text = page.getByTestId("stop-page").frameLocator("iframe").first().locator(selector)
  await webExpect(text).toHaveAttribute("data-ql-text", "")
  await text.click()
  await text.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
  })
  await page.keyboard.type(words)
  await page.keyboard.press("Enter")
}

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "words changed on the Plan's page reach the file and the planner, and are what is approved",
  async () => {
    const at = await atStop({ factory: "standard", stop: "plan" })
    const { browser, page, frame, errors } = await openApp(at)
    const { route, version, hash } = at
    try {
      // The planner writes another version as Edit is pressed: Edit begins on that one.
      await Bun.write(at.file, PAGE.replace("<td>Nothing</td>", "<td>Something</td>"))
      await page.getByTestId("stop-edit").click()
      await webExpect(frame.locator("td").nth(1)).toHaveText("Something")
      await type(page, "td >> nth=1", " new")
      await webExpect.poll(() => Bun.file(at.file).text()).toContain("<td>Something new</td>")
      await page.getByRole("button", { name: "Undo", exact: true }).click()
      await webExpect.poll(() => Bun.file(at.file).text()).toContain("<td>Something</td>")
      await page.getByTestId("edit-done").click()
      await Bun.write(at.file, PAGE)
      await webExpect(frame.locator("td").nth(1)).toHaveText("Nothing")

      // The App scrolls the page, also one that would keep the gesture for itself.
      const scrolled = () => page.getByTestId("task-scroll").evaluate((el) => el.scrollTop)
      await frame.locator("h1").hover()
      await page.mouse.wheel(0, 300)
      await webExpect.poll(scrolled).toBeGreaterThan(0)
      // Opened again it stands where it was, and the first wheel over the page takes over at once.
      const was = await scrolled()
      await page.waitForTimeout(300)
      await page.reload()
      await webExpect.poll(scrolled).toBe(was)
      await frame.locator("main").hover({ position: { x: 40, y: was + 200 } })
      await page.mouse.wheel(0, 200)
      await webExpect.poll(scrolled).toBeGreaterThan(was)
      await page.waitForTimeout(3300)
      expect(await scrolled()).toBeGreaterThan(was)
      await page.mouse.wheel(0, -900)
      await webExpect.poll(scrolled).toBe(0)

      const top = () => frame.locator("h1").evaluate((el) => el.getBoundingClientRect().top)
      const before = [await top(), await page.locator(".stop-frame iframe").boundingBox()]
      const read = await version()

      await page.getByTestId("stop-edit").click()
      await webExpect(page.getByTestId("edit-done")).toBeVisible()
      expect([await top(), await page.locator(".stop-frame iframe").boundingBox()]).toEqual(before)
      await type(page, "p.lead", " Nothing else.")
      await type(page, "td >> nth=1", " at all")
      await webExpect(page.getByTestId("edit-count")).toHaveText("2 edits")
      await page.getByTestId("spot-tools").getByRole("button", { name: "Alignment" }).click()
      await page.getByRole("menuitemradio", { name: "Align center" }).click()
      await until(() => Bun.file(at.file).size > PAGE.length + 30)
      await shot(page, "real-plan-edit")

      const wanted = PAGE.replace("&amp; exits.", "&amp; exits. Nothing else.").replace(
        "<td>Nothing</td>",
        '<td style="text-align:center">Nothing at all</td>',
      )
      await webExpect.poll(() => Bun.file(at.file).text()).toBe(wanted)

      // Undo takes the last step back, Redo brings it again: on the disk as on the screen.
      await page.getByRole("button", { name: "Undo", exact: true }).click()
      await webExpect
        .poll(() => Bun.file(at.file).text())
        .toBe(wanted.replace(' style="text-align:center"', ""))
      await page.getByRole("button", { name: "Redo", exact: true }).click()
      await webExpect.poll(() => Bun.file(at.file).text()).toBe(wanted)
      // The person's own save is never announced to them as somebody else's.
      await webExpect(page.locator(".stop-newer")).toHaveCount(0)

      await page.getByTestId("edit-done").click()
      await webExpect(page.getByTestId("stop-edit")).toBeVisible()
      await until(() => typedText(at.typed).includes("\r"))
      const comments = await readComments(at.ctx, await at.load())
      const told = `${typedText(at.typed)}\n${comments.map(({ remark }) => remark).join("\n")}`
      for (const words of [
        "Every release says which one it is & exits.",
        "Every release says which one it is & exits. Nothing else.",
        "Nothing at all",
        "01-plan.md",
      ])
        expect(told).toContain(words)
      await shot(page, "real-plan-done")

      // Approve says what it waits for; a click asks first. The planner writes the Plan's text
      // and opens the approval again, which ends the wait.
      const taking = page.getByTestId("approve-review-badge")
      await webExpect(taking).toHaveText("Taking in your edit")
      await page.getByRole("button", { name: /^Approve Plan/ }).click()
      const asks = page.getByTestId("approve-anyway-dialog")
      await webExpect(asks).toContainText("Wait until the Plan’s text says the same as the page")
      await shot(page, "real-plan-waits")
      await asks.getByRole("button", { name: "Wait for agent" }).click()
      await webExpect(taking).toBeVisible()
      const text = join(dirname(dirname(at.file)), "01-plan.md")
      await Bun.write(
        text,
        (await Bun.file(text).text()).replace("One help line.", "Nothing else."),
      )
      value(await open(at.ctx, await at.load(), "01-plan.md"))
      await webExpect(taking).toHaveCount(0, { timeout: 45_000 })

      // The agent draws it again and takes that back: the person's own version is on the screen again.
      await Bun.write(at.file, wanted.replace("Print the version", "Print it"))
      await webExpect(frame.locator("h1")).toHaveText("Print it", { timeout: 45_000 })
      await Bun.write(at.file, wanted)
      await webExpect(frame.locator("h1")).toHaveText("Print the version", { timeout: 45_000 })

      // The version from before the edit is refused; the one on the screen is taken.
      const old = await at.server.api(`${route}/gate`, {
        method: "POST",
        body: JSON.stringify({ decision: "approved", pageDigest: read }),
      })
      expect(old.ok).toBe(false)
      expect(await old.text()).toContain("The page changed while you were reading.")
      const own = await version()
      const taken = await at.server.api(`${route}/gate`, {
        method: "POST",
        body: JSON.stringify({ decision: "approved", pageDigest: own }),
      })
      expect(await taken.text()).toContain('"ok":true')

      // Approved: the page is fixed, on the screen and for anyone who asks the server.
      await page.goto(`${at.server.base}/${hash}`)
      await page.reload()
      await webExpect(frame.locator("h1")).toHaveText("Print the version")
      await webExpect(page.getByTestId("task-more")).toBeVisible()
      await webExpect(page.getByTestId("stop-edit")).toHaveCount(0)
      const late = await at.server.api(
        `${route}/artifacts/${encodeURIComponent("artifacts/page-plan.html")}/edit`,
        {
          method: "POST",
          body: JSON.stringify({ kind: "undo" }),
        },
      )
      expect(late.ok).toBe(false)
      expect(await Bun.file(at.file).text()).toBe(wanted)
      await shot(page, "real-plan-approved")
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await at.close()
    }
  },
)

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "at a stop that takes a decision the changed words wait for it, unless the person asks now",
  async () => {
    const at = await atStop({ factory: "bugfix", stop: "reproduce" })
    const { browser, page, frame, errors } = await openApp(at)
    const comments = async () => readComments(at.ctx, await at.load())
    try {
      await page.getByTestId("stop-edit").click()
      await type(page, "h1", " once")
      await webExpect(page.getByTestId("edit-count")).toHaveText("1 edit")
      await page.getByTestId("edit-done").click()
      await webExpect(page.getByTestId("stop-edit")).toBeVisible()
      // Its versions are one click away in the menu; restoring one shows it at once, behind the dialog.
      await page.getByTestId("task-more").click()
      await page.getByTestId("stop-source-open").click()
      await webExpect(page.getByRole("textbox", { name: "HTML source" })).not.toHaveValue("")
      await shot(page, "real-source")
      await page.getByRole("radio", { name: "History" }).click()
      await webExpect(page.getByText("Current", { exact: true })).toHaveCount(1)
      await shot(page, "real-history")
      await page.getByTestId("artifact-restore").first().click()
      await webExpect(frame.locator("h1")).toHaveText("Print the version")
      await webExpect(page.getByText("Current", { exact: true })).toHaveCount(1)
      await shot(page, "real-restored")
      expect(await Bun.file(at.file).text()).toBe(PAGE)
      await page.keyboard.press("Escape")
      await webExpect(page.getByTestId("stop-source")).toHaveCount(0)
      await page.getByTestId("stop-edit").click()
      // Its agent heard of the first words, so taking them back is an edit it has not heard of yet.
      await webExpect(page.getByTestId("edit-count")).toHaveText("1 edit · 1 comment")
      await type(page, "h1", " twice")
      await webExpect(page.getByTestId("edit-count")).toHaveText("1 edit · 1 comment")
      await page.getByTestId("edit-done").click()
      await openFact(page, "stop-comments")
      await webExpect(page.getByText("You edited 1 passage.").last()).toBeVisible()
      await shot(page, "done-comments")
      const all = await comments()
      expect(all).toHaveLength(2)
      const kept = all.at(-1)
      expect(kept?.remark).toContain("Print the version twice")
      expect(kept?.delivered).not.toBe(true)
      expect(typedText(at.typed)).toBe("")

      await page.keyboard.press("Escape")
      await webExpect(page.getByTestId("fact-panel")).toHaveCount(0)
      await frame.locator("p.lead").click({ clickCount: 3 })
      await page.getByTestId("artifact-feedback-chip").click()
      const field = page.getByTestId("quick-ask")
      await field.getByRole("textbox").fill("Which release?")
      await field.getByText("Ask now").click()
      await shot(page, "real-ask-now")
      await field.getByRole("button", { name: /^Send to/ }).click()
      await until(() => typedText(at.typed).includes("Which release?"))
      expect(await comments()).toHaveLength(2)

      await page.keyboard.press("Escape")
      await page.getByTestId("stage-gate-changes").click()
      await page.getByTestId("stage-gate-send").click()
      // The round takes the words along: the agent reads them with its next move.
      await webExpect
        .poll(async () => (await comments()).every(({ delivered }) => delivered))
        .toBe(true)
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await at.close()
    }
  },
)
