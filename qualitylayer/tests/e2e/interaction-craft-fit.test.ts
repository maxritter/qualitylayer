import { afterAll, test as bunTest, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Item } from "../../src/core/items.ts"
import { pidAlive } from "../../src/core/self.ts"
import {
  findChrome,
  launchChrome,
  macHeadlessShell,
  type Page,
  showTaskList,
} from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import {
  type PlanControlTask,
  planApprovalLabel,
  planControlsScript,
} from "../helpers/launch-options.ts"
import { present } from "../helpers/present"
import { leaveAtPlan, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

// Every test has a repository, App and browser of its own and ends them itself, so they run side by
// side. `repo`, `server` and `browser` stand for the ones of the test that is running; a test sets
// them through `own()`.
type Repo = Awaited<ReturnType<typeof tmpRepo>>
type Server = Awaited<ReturnType<typeof startCockpit>>
type Browser = Awaited<ReturnType<typeof launchChrome>>
type Own = { repo?: Repo; server?: Server; browser?: Browser }
const running = new AsyncLocalStorage<Own>()
const own = () => running.getStore() as Own
const repo = new Proxy({} as Repo, { get: (_, key) => Reflect.get(own().repo as Repo, key) })
const server = new Proxy({} as Server, {
  get: (_, key) => Reflect.get(own().server as Server, key),
})
const browser = new Proxy({} as Browser, {
  get: (_, key) => Reflect.get(own().browser as Browser, key),
})
type OwnedCraft = { root: string; serverPid?: number; browserPid?: number }
const cleaned: OwnedCraft[] = []
function assertCraftCleanup(owned: OwnedCraft) {
  if (!existsSync(owned.root)) return
  throw new Error(
    `Craft fixture root remains after cleanup: ${JSON.stringify({
      ...owned,
      entries: readdirSync(owned.root).slice(0, 16),
      serverAlive: owned.serverPid === undefined ? null : pidAlive(owned.serverPid),
      browserAlive: owned.browserPid === undefined ? null : pidAlive(owned.browserPid),
    })}`,
  )
}

async function craftFixture() {
  const chrome =
    process.env.CHROME_PATH || (process.platform === "darwin" ? macHeadlessShell() : findChrome())
  if (!chrome) throw new Error("The craft-fit fixture requires the isolated test browser")
  const fixture = await tmpRepo()
  fixture.env.QUALITYLAYER_CHROME = chrome
  return fixture
}

const test = (name: string, body: () => unknown) =>
  bunTest.concurrent(name, async () => {
    const mine: Own = {}
    try {
      await running.run(mine, async () => body())
    } finally {
      const owned = mine.repo && {
        root: mine.repo.root,
        serverPid: mine.server?.pid,
        browserPid: mine.browser?.pid,
      }
      await mine.browser?.close()
      await mine.server?.kill()
      mine.repo?.cleanup()
      if (owned) {
        cleaned.push(owned)
        assertCraftCleanup(owned)
      }
    }
  })
afterAll(() => {
  for (const owned of cleaned) assertCraftCleanup(owned)
})

test("craft cleanup rejects a retained owned profile instead of reporting success", () => {
  const root = mkdtempSync(join(tmpdir(), "qualitylayer-test-craft-cleanup-"))
  try {
    mkdirSync(join(root, "ql-artifact-chrome-retained"))
    expect(() => assertCraftCleanup({ root })).toThrow("ql-artifact-chrome-retained")
    rmSync(root, { recursive: true, force: true })
    expect(() => assertCraftCleanup({ root })).not.toThrow()
    mkdirSync(join(root, "ql-artifact-chrome-late"), { recursive: true })
    expect(() => assertCraftCleanup({ root })).toThrow("ql-artifact-chrome-late")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
async function artifactsStage(page: Page) {
  await page.waitFor(
    "document.querySelector('[data-testid=step-page] [data-testid=artifact-preview]')&&document.querySelector('[data-testid=step-page] [data-testid=preview-actions] button')",
  )
}
test("a compact artifact's label and opening link remain separate at desktop and phone width", async () => {
  own().repo = await craftFixture()
  const trace = await runAgent(repo, "verify a compact design decision", { gate: leaveAtPlan })
  expect((await repo.run(["artifact", "new", "message", "--task", trace.taskSlug])).json.ok).toBe(
    true,
  )
  const plan = join(taskFolder(repo.repo, trace.taskSlug), "01-plan.md")
  await Bun.write(
    plan,
    (await Bun.file(plan).text()).replace(
      "## Approach",
      "## Interface\n\n<!-- ql:artifact message -->\n<!-- /ql:artifact -->\n\n## Approach",
    ),
  )
  own().server = await startCockpit(repo)
  const id = present(
    ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (t) => t.slug === trace.taskSlug,
    ),
    "the task",
  ).id
  own().browser = await launchChrome(repo.env.QUALITYLAYER_CHROME as string, {
    window: { width: 1280, height: 900 },
    env: repo.env,
  })
  const page = await browser.open(
    `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
  )
  await artifactsStage(page)
  for (const width of [1280, 390]) {
    await page.viewport(width, 900)
    await page.evaluate(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    )
    // The page re-lays out for a moment after a resize (the card is narrower than its label for
    // 100-200 ms on a slow machine); the bar is judged where the layout has settled.
    await page.waitFor(
      `(() => {
      const bar=document.querySelector('[data-testid=stop-document] [data-testid=figure-card] .gal-fig-head');
      const label=bar?.querySelector('.gal-tab-label')?.getBoundingClientRect();
      const link=bar?.querySelector('[data-testid=preview-actions] button')?.getBoundingClientRect();
      return label&&link&&label.width>0&&link.width>0&&(link.left>=label.right+4||link.top>=label.bottom+4)
    })()`,
      10_000,
    )
  }
})
test("a settled Plan has the same single waiting approval in its header and navigation", async () => {
  own().repo = await craftFixture()
  const trace = await runAgent(repo, "check the settled approval count", {
    gate: leaveAtPlan,
  })
  own().server = await startCockpit(repo)
  const id = present(
    ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (t) => t.slug === trace.taskSlug,
    ),
    "the task",
  ).id
  const path = `/api/tasks/${encodeURIComponent(id)}/interaction`
  const read = (await server.json(path)).interaction as { turn: { items: Item[] } }
  const leaves = (items: Item[]): Item[] =>
    items.flatMap((i) => (i.children ? leaves(i.children) : [i]))
  for (const item of leaves(read.turn.items).filter(
    (i) => !i.uncounted && i.state === "open" && i.answers.options.length,
  )) {
    expect(
      (
        await server.json(`${path}/turn/item`, {
          method: "POST",
          body: JSON.stringify({
            item: item.id,
            seen: item.digest,
            answer: { kind: item.answers.options[0], at: Date.now() },
          }),
        })
      ).ok,
    ).toBe(true)
  }
  own().browser = await launchChrome(repo.env.QUALITYLAYER_CHROME as string, {
    window: { width: 1280, height: 900 },
    env: repo.env,
  })
  const page = await browser.open(
    `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
  )
  const planTask = (await server.json(`/api/tasks/${encodeURIComponent(id)}`))
    .task as PlanControlTask
  await page.waitFor(
    `document.querySelector('[data-testid=document-workspace][data-full-size=false]') && (${planControlsScript(planTask, true)})`,
  )
  expect(
    await page.evaluate<number>(
      `[...document.querySelectorAll('[data-testid=plan-review-actions] button')].filter(b=>b.textContent.trim()===${JSON.stringify(planApprovalLabel(planTask))} && !b.disabled).length`,
    ),
  ).toBe(1)
  expect(
    await page.evaluate<boolean>("!!document.querySelector('[data-testid=task-item] .q-m-you')"),
  ).toBe(true)
  expect(
    await page.evaluate<string>(
      "document.querySelector('.ir-home-nav .ir-place-count').textContent",
    ),
  ).toBe("1")
  if (process.env.QUALITYLAYER_DOCS_SHOTS)
    await Bun.write(
      join(process.env.QUALITYLAYER_DOCS_SHOTS, "settled-plan-count-1280.png"),
      await page.screenshot(),
    )
  expect(page.errors).toEqual([])
})
test("phone keeps the selected phase while reading and Files exposes all three steps", async () => {
  own().repo = await craftFixture()
  const trace = await runAgent(repo, "verify compact phase navigation", {
    build: true,
    stopAt: "final",
  })
  own().server = await startCockpit(repo)
  const task = ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
    (t) => t.slug === trace.taskSlug,
  )
  if (!task) throw new Error("no fixture task")
  own().browser = await launchChrome(repo.env.QUALITYLAYER_CHROME as string, {
    window: { width: 390, height: 900 },
    env: repo.env,
  })
  const page = await browser.open(
    `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}/implement`,
  )
  for (const [view, label, file] of [
    ["implement", "Implement", "02-implement.md"],
    ["verify", "Verify", "03-verify.md"],
  ] as const) {
    await page.evaluate(
      `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(task.id)}/${view}`)};true`,
    )
    await page.waitFor(
      `[...document.querySelectorAll('[data-testid=task-steps] nav .tb-step')].some(button=>button.getAttribute('aria-current')==='step'&&button.textContent.trim()==='${label}'&&button.getBoundingClientRect().width>0)`,
    )
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=task-steps] nav .tb-step[aria-current=step]').textContent.trim()",
      ),
    ).toBe(label)
    await page.click("[data-testid=task-steps] nav .tb-step[aria-current=step]")
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=task-steps] nav .tb-step[aria-current=step]').textContent.trim()",
      ),
    ).toBe(label)
    if (
      !(await page.evaluate<boolean>(
        "document.querySelector('[data-testid=task-view]')?.dataset.rail==='open'",
      ))
    )
      await page.click("[data-testid=sidebar-button]")
    await page.click("#rs-tab-files")
    await page.click(
      `[data-testid=files-tab] button[data-testid=document-row][data-step=${JSON.stringify(view)}]`,
    )
    await page.waitFor("document.querySelector('[data-testid=document-workspace]')")
    expect(await page.evaluate<string>("decodeURIComponent(location.hash)")).toContain(file)
    if (
      !(await page.evaluate<boolean>(
        "document.querySelector('[data-testid=task-view]')?.dataset.rail==='open'",
      ))
    )
      await page.click("[data-testid=sidebar-button]")
    await page.click("#rs-tab-files")
    await page.waitFor("document.querySelector('[role=dialog] [data-testid=files-tab]')")
    const names = await page.evaluate<string[]>(
      "[...document.querySelectorAll('[role=dialog] [data-testid=files-tab] li[data-file]')].map(row=>row.dataset.file).filter(name=>/^0[1-3]-(plan|implement|verify)\\.md$/.test(name))",
    )
    expect(names).toEqual(["01-plan.md", "02-implement.md", "03-verify.md"])
    await page.press("Escape")
    await page.waitFor("!document.querySelector('[role=dialog] [data-testid=files-tab]')")
    // Focus can still animate its tooltip after the Files dialog leaves the DOM.
    await page.evaluate("document.fonts.ready.then(() => true)")
    await page.waitFor(`(async () => {
      const finite = () => document.getAnimations().filter(animation =>
        animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime))
      await Promise.allSettled(finite().map(animation => animation.finished))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return finite().length === 0
    })()`)
    expect(await page.evaluate<boolean>("document.documentElement.scrollWidth<=innerWidth")).toBe(
      true,
    )
    if (process.env.QUALITYLAYER_DOCS_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_DOCS_SHOTS, `compact-${view}-390.png`),
        await page.screenshot(),
      )
  }
  await page.viewport(1280, 900)
  await page.waitFor(
    "document.querySelector('[data-testid=task-steps] nav')?.getBoundingClientRect().height>0",
  )
  expect(
    await page.evaluate<number>(
      "document.querySelectorAll('[data-testid=task-steps] nav .tb-step[data-step]').length",
    ),
  ).toBe(3)
  expect(page.errors).toEqual([])
})

test("artifact previews retain readable card widths when both sidebars are open", async () => {
  own().repo = await craftFixture()
  const trace = await runAgent(repo, "choose between two version views", { gate: leaveAtPlan })
  for (const name of ["version-view", "help-view"])
    expect(
      (
        await repo.run([
          "artifact",
          "new",
          name,
          "--task",
          trace.taskSlug,
          "--purpose",
          "Compare a version display",
        ])
      ).json.ok,
    ).toBe(true)
  const plan = join(taskFolder(repo.repo, trace.taskSlug), "01-plan.md")
  await Bun.write(
    plan,
    (await Bun.file(plan).text()).replace(
      "## Approach",
      "## Interface\n\n<!-- ql:artifact version-view -->\n<!-- /ql:artifact -->\n\n<!-- ql:artifact help-view -->\n<!-- /ql:artifact -->\n\n## Approach",
    ),
  )
  own().server = await startCockpit(repo)
  const id = present(
    ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (t) => t.slug === trace.taskSlug,
    ),
    "the task",
  ).id
  own().browser = await launchChrome(repo.env.QUALITYLAYER_CHROME as string, {
    window: { width: 1280, height: 900 },
    env: repo.env,
  })
  const page = await browser.open(
    `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
  )
  await artifactsStage(page)
  await showTaskList(page)
  await page.waitFor(
    "document.querySelector('[data-testid=shell]').dataset.nav==='open' && document.querySelector('[data-testid=sidebar]').getBoundingClientRect().width>=200",
  )
  if (
    await page.evaluate<boolean>(
      "document.querySelector('[data-testid=task-view]')?.dataset.rail==='closed'",
    )
  )
    await page.press("]")
  await page.waitFor("document.querySelector('[data-testid=task-view]').dataset.rail==='open'")
  expect(
    await page.evaluate<boolean>(
      "document.querySelector('[data-testid=sidebar]').getBoundingClientRect().width>=200",
    ),
  ).toBe(true)
  const files: string[] = []
  for (const name of ["version-view", "help-view"]) {
    const selector = `[data-testid=step-page] [data-testid=artifact-preview][data-file="artifacts/${name}.html"]`
    await page.waitFor(`document.querySelector(${JSON.stringify(selector)})`)
    // A preview draws its screen only once it is near the view.
    await page.evaluate(
      `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'});true`,
    )
    // An idle preview shows the picture kept of the page; the live page stands in while there is none.
    await page.waitFor(
      `(()=>{const shown=document.querySelector(${JSON.stringify(`${selector} :is(iframe,img)`)});return shown&&(shown.tagName==='IFRAME'||shown.naturalWidth>0)})()`,
    )
    files.push(
      await page.evaluate<string>(
        `document.querySelector(${JSON.stringify(selector)}).dataset.file`,
      ),
    )
    expect(
      await page.evaluate<boolean>(
        `(()=>{const preview=document.querySelector(${JSON.stringify(selector)}),reader=preview.closest('[data-testid=step-page]');return preview.getBoundingClientRect().width>=Math.min(200,reader.clientWidth)})()`,
      ),
    ).toBe(true)
    expect(
      await page.evaluate<boolean>(
        `(()=>{const card=document.querySelector(${JSON.stringify(selector)}).closest('[data-testid=figure-card]');return [...card.querySelectorAll('.gal-tab-label,[data-testid=preview-actions] .meta')].every(el=>el.scrollWidth<=el.clientWidth+1)})()`,
      ),
    ).toBe(true)
  }
  expect(new Set(files).size).toBe(2)
  if (process.env.QUALITYLAYER_DOCS_SHOTS)
    await Bun.write(
      join(process.env.QUALITYLAYER_DOCS_SHOTS, "artifact-cards-narrow-1280.png"),
      await page.screenshot(),
    )
  expect(page.errors).toEqual([])
})
