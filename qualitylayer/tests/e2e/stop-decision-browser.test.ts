// A person decides on the page they have in front of them: redrawn while they read, the App says so and
// approves nothing until they looked at the new version. The real App, server and factory run.

import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { open } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask, registerProject, type Task } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { routeHash } from "../../src/ui/hooks-route-hash.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { openCopyAs } from "../helpers/task-menu.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
const shots = process.env.QUALITYLAYER_DOCS_SHOTS
const CHANGED = "The page changed while you were reading. Look at the new version, then decide."

const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

/** Long enough that reading it means scrolling. */
const long = (words: string) =>
  `<!doctype html><html><head><title>Page</title></head><body><main><h1>${words}</h1>${`<p style="height:300px">${words}, in detail</p>`.repeat(12)}<section data-ql-proof></section></main></body></html>`

async function atStop(factory: "bugfix" | "standard", stop: string) {
  await ensureBuilt()
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = value(await resolveRepo(ctx))
  await registerProject(ctx, ref)
  const started = value(
    await startTaskCmd(ctx, ["Clock is off", "--factory", `ql/${factory}`, "--app"]),
  ) as { task: string }
  const load = async (): Promise<Task> => {
    const task = await loadTask(ctx, ref, started.task)
    if (task === null) throw new Error("Missing task")
    return task
  }
  const task = await load()
  const draw = async (words: string) => {
    const file = join(task.dir, `artifacts/page-${stop}.html`)
    await mkdir(dirname(file), { recursive: true })
    await Bun.write(file, long(words))
  }
  const run = async () => {
    const pin = await readTaskFactoryRun(ctx, task.runtimeDir)
    if (pin === null) throw new Error("Missing run")
    return pin
  }
  await draw("First version")
  if (stop === "plan") {
    const plan = join(task.dir, "01-plan.md")
    await Bun.write(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
    await Bun.write(join(task.dir, "agents/01-plan.md"), TASK_PLAN_AGENTS)
    value(await open(ctx, task, "01-plan.md"))
  } else
    value(
      await factoryCmd(ctx, ["complete", "--attempt", String((await run()).executingAttemptId)]),
    )
  const id = `${ref.id}~${task.slug}`
  const server = await startCockpit(repo)
  const url = `${server.base}/?token=${server.token}${routeHash({
    view: "task",
    id,
    doc: stop === "plan" ? "01-plan.md" : `stage:${stop}`,
    ...(stop === "plan" ? {} : { stageId: stop }),
  })}`
  return { repo, server, id, url, load, draw, run }
}

/** Scroll into the page, have it redrawn, and wait until the App offers the new version. */
async function redrawnWhileReading(page: Page, draw: (words: string) => Promise<void>) {
  await page.waitFor("(document.querySelector('.stop-frame iframe')?.clientHeight ?? 0) > 2000")
  await page.evaluate(
    "document.querySelector('[data-testid=stop-page]').closest('[data-scroll-root]').scrollTop = 1200",
  )
  await draw("Second version")
  await page.waitFor("document.querySelector('.stop-newer')", 20_000)
}

const shot = async (page: Page, name: string) => {
  if (shots) await Bun.write(`${shots}/${name}.png`, await page.screenshot())
}

const showNewer = async (page: Page) => {
  await page.click(".stop-newer button")
  await page.waitFor("!document.querySelector('.stop-newer')")
  await page.waitFor("document.querySelectorAll('.stop-frame').length === 1")
}

/** What Copy as Markdown puts on the clipboard for the page as it stands on the screen. */
async function copied(page: Page): Promise<string> {
  await page.evaluate(
    "window.copiedText = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copiedText = text } } })",
  )
  await openCopyAs(page)
  await page.click("[data-testid=copy-markdown]")
  await page.waitFor("window.copiedText !== null")
  return page.evaluate<string>("window.copiedText")
}

/** The page inside the request Share › File sends for the version on the screen. */
async function exported(page: Page): Promise<string> {
  await page.evaluate(`(() => {
    window.exportedPage = null
    const real = window.fetch
    window.fetch = (...args) => {
      const body = args[1]?.body
      if (typeof body === 'string' && body.includes('"format":"html"')) window.exportedPage = body
      return real(...args)
    }
  })()`)
  const press = (name: string) =>
    page.waitFor(
      `(() => { const b = [...document.querySelectorAll('button')].find((each) => each.textContent.trim() === '${name}' && !each.disabled); b?.click(); return b !== undefined })()`,
    )
  await press("Share")
  await page.waitFor("document.querySelector('[data-testid=share-held]')")
  await press("File")
  await press("Export HTML")
  await page.waitFor("window.exportedPage !== null")
  await page.press("Escape")
  return page.evaluate<string>("window.exportedPage")
}

test.skipIf(chrome === null)(
  "a factory's own stage: refused with the reason, approved once the new version was read",
  async () => {
    const at = await atStop("bugfix", "reproduce")
    const browser = await launchChrome(chrome as string, { window: { width: 1280, height: 900 } })
    try {
      const page = await browser.open(at.url)
      await redrawnWhileReading(page, at.draw)
      await page.click("[data-testid=stage-gate-approve]")
      await page.waitFor("document.querySelector('[data-testid=factory-stage-gate] [role=alert]')")
      await shot(page, "stage-refused")
      // Nothing covers or cuts the reason: it is what stands at its own place on the screen.
      expect(
        await page.evaluate<boolean>(`(() => {
          const said = document.querySelector('[data-testid=factory-stage-gate] [role=alert]');
          const { x, y, width, height } = said.getBoundingClientRect();
          return document.elementFromPoint(x + width / 2, y + height - 6) === said;
        })()`),
      ).toBe(true)
      expect(
        await page.evaluate<string>(
          "document.querySelector('[data-testid=factory-stage-gate] [role=alert]').textContent",
        ),
      ).toBe(CHANGED)
      expect((await at.run()).executingStageId).toBe("reproduce")
      await showNewer(page)
      await page.click("[data-testid=stage-gate-approve]")
      await page.waitFor("!document.querySelector('[data-testid=factory-stage-gate]')")
      expect((await at.run()).executingStageId).toBe("root-cause")
      const kept = await at.server.json(
        `/api/tasks/${encodeURIComponent(at.id)}/artifacts/${encodeURIComponent("artifacts/page-reproduce.html")}/revision?id=approved`,
      )
      expect(String(kept.html)).toContain("Second version")
    } finally {
      await browser.close()
      await at.server.stop()
      await at.repo.cleanup()
    }
  },
)

test.skipIf(chrome === null)(
  "the Plan: the approval waits until the person looked at the new version",
  async () => {
    const at = await atStop("standard", "plan")
    const browser = await launchChrome(chrome as string, { window: { width: 1280, height: 900 } })
    const approve = async (page: Page) => {
      await page.evaluate(
        "[...document.querySelectorAll('[data-testid=plan-review-actions] button')].find(b=>b.textContent.trim()==='Approve Plan').click()",
      )
      await page.waitFor("document.querySelector('[data-testid=implement-start]')")
      await page.click('[data-testid=implement-start] label:has(input[value="terminal"])')
      await page.click("[data-testid=implement-start] .q-launch-prompt-inline button")
    }
    try {
      const page = await browser.open(at.url)
      expect(await copied(page)).toContain("# First version")
      await redrawnWhileReading(page, at.draw)
      // Copy and Export take what is read, until the person takes the newer version.
      expect(await copied(page)).toContain("# First version")
      expect(await exported(page)).toContain("<h1>First version")
      await shot(page, "plan-tools-while-held")
      await approve(page)
      await page.waitFor(`document.body.textContent.includes(${JSON.stringify(CHANGED)})`)
      await shot(page, "plan-refused")
      expect((await at.load()).stage).toBe("plan")
      await page.press("Escape")
      await page.waitFor("!document.querySelector('[data-testid=implement-start]')")
      await showNewer(page)
      expect(await copied(page)).toContain("# Second version")
      await approve(page)
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(at.id)}').then(r=>r.json()).then(r=>r.task.gate.decision === 'approved')`,
      )
    } finally {
      await browser.close()
      await at.server.stop()
      await at.repo.cleanup()
    }
  },
)
