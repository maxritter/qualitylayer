import { expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { join } from "node:path"
import { sourceRevision } from "../../src/core/artifact/workspace.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { inCode } from "../../src/core/text-boundaries.ts"
import { realCtx } from "../../src/ctx.ts"
import type { CommentThread } from "../../src/interaction/contracts.ts"
import { artifactMenu } from "../helpers/artifactMenu.ts"
import { commentHere, startEdit } from "../helpers/artifactView.ts"
import { findChrome, launchChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import {
  recordingAgent,
  startWakeSession,
  stopWakeSession,
  typedText,
  until,
} from "../helpers/wakeSession.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"
// Every case builds a repository, task and App of its own (the cases copy, rename, delete and edit
// the same artifacts, so they cannot share one) and ends them itself.
// On a small runner three browsers at once starve each other, so the cases follow one another.
// `cockpit`, `caseId()` and `caseDir()` stand for the ones of the case that is running.
type Own = { repo: TmpRepo; cockpit: Cockpit; id: string; dir: string }
const running = new AsyncLocalStorage<Own>()
const cockpit = new Proxy({} as Cockpit, {
  get: (_, key) => Reflect.get((running.getStore() as Own).cockpit, key),
})
const caseId = () => (running.getStore() as Own).id
const caseDir = () => (running.getStore() as Own).dir
const inItsOwnFixture = (body: () => Promise<unknown>) => async () => {
  const fixture = await buildFixture()
  try {
    await running.run(fixture, body)
  } finally {
    await fixture.cockpit.kill()
    fixture.repo.cleanup()
  }
}
const caseTest = Object.assign(
  (name: string, body: () => Promise<unknown>) => test(name, inItsOwnFixture(body)),
  {
    skipIf: (skipped: boolean) => (name: string, body: () => Promise<unknown>) =>
      test.skipIf(skipped)(name, inItsOwnFixture(body)),
  },
)
/** Chooses one of the views in an artifact's details. */
const SHOW = (view: "Source" | "History") =>
  `[...document.querySelectorAll("[data-testid=artifact-manager] [role=radio]")].find((each) => each.textContent === ${inCode(view)}).click()`
const board = (title: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="Illustrative onboarding direction"><meta name="viewport" content="width=1280"><style>body{margin:0;padding:32px;font:16px/1.5 system-ui;background:white;color:#171717}h1{font-size:32px}button{padding:12px 18px;border:0;border-radius:8px;background:#2076c5;color:white}html[data-theme=dark] body{background:#171717;color:#ededed}</style></head><body><h1>${title}</h1><p>Plan your first change with your agent.</p><button onclick="this.textContent='Project selected'">Choose a project</button></body></html>`

async function buildFixture(): Promise<Own> {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.QUALITYLAYER_CHROME = chrome as string
  const made = await repo.run(["task", "start", "local artifact workspace"])
  const dir = await seedPlanWithArtifact(repo, String(made.json.task))
  await Bun.write(join(dir, "artifacts/welcome.html"), board("Welcome"))
  await Bun.write(join(dir, "artifacts/alternative.html"), board("A simpler first step"))
  const cockpit = await startCockpit(repo)
  const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
  return { repo, cockpit, id, dir }
}

caseTest.skipIf(skip)(
  "native artifact controls compare/search, preserve return navigation, duplicate, rename and delete",
  async () => {
    const browser = await launchChrome(chrome as string, { window: { width: 1440, height: 900 } })
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(caseId())}/${encodeURIComponent("artifacts/welcome.html")}`,
      )
      await page.waitFor("document.querySelector('[data-testid=artifact-page]')")
      await artifactMenu(page, "Compare artboards")
      // The comparison draws a moment after the menu item is chosen; typing does not wait for its field.
      await page.waitFor("document.querySelector('.dc-tools input[type=\"search\"]')")
      await page.type('.dc-tools input[type="search"]', "A simpler", { replace: true })
      await page.waitFor("document.querySelectorAll('.dc-board').length===1")
      await page.click('[aria-label="Zoom canvas in"]')
      const firstZoom = await page.evaluate<number>(
        "Number(document.querySelector('[aria-label=\"Canvas zoom\"]').textContent.replace('%',''))",
      )
      await page.press("Enter")
      expect(
        await page.evaluate<number>(
          "Number(document.querySelector('[aria-label=\"Canvas zoom\"]').textContent.replace('%',''))",
        ),
      ).toBeGreaterThan(firstZoom)
      await page.click('[aria-label="Zoom canvas out"]')
      await page.click(".dg-zoom .pct")
      await page.type('.dc-tools input[type="search"]', "", { replace: true })
      await page.click(".dc-selection button")
      await page.waitFor("document.querySelectorAll('.dc-board').length===1")
      await page.click('[aria-label="Back to artifact"]')
      await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')===null")
      await artifactMenu(page, "Source and history")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager] input')")
      await page.type(
        '[data-testid=artifact-manager] input[placeholder="welcome-alternative"]',
        "gui-copy",
        { replace: true },
      )
      await page.click(".dm-actions button:first-child")
      await page.waitFor("location.hash.includes('gui-copy')")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager]')===null")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-copy.html")).exists()).toBe(true)
      await artifactMenu(page, "Source and history")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager] input')")
      await page.type(
        '[data-testid=artifact-manager] input[placeholder="welcome-alternative"]',
        "gui-renamed",
        { replace: true },
      )
      // Deliver the real mutation reply only after the viewer saw the new list.
      await page.evaluate(`(() => {
        const original = window.fetch
        let release
        const seen = new Promise(resolve => { release = resolve })
        window.fetch = async (...args) => {
          const reply = await original(...args)
          const path = new URL(reply.url).pathname
          if (path.endsWith("/workspace") && reply.ok) {
            await seen
            window.beforeRename = location.hash
            window.fetch = original
          }
          if (path.endsWith("/artifacts") && reply.ok) {
            const files = await reply.clone().json()
            if (files.task?.some(item => item.file === "artifacts/gui-renamed.html"))
              requestAnimationFrame(() => requestAnimationFrame(release))
          }
          return reply
        }
      })()`)
      await page.click(".dm-actions button:last-child")
      await page.waitFor("window.beforeRename")
      expect(await page.evaluate<string>("window.beforeRename")).toContain("gui-copy")
      await page.waitFor("location.hash.includes('gui-renamed')")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager]')===null")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-copy.html")).exists()).toBe(false)
      await artifactMenu(page, "Source and history")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager] input')")
      await page.click("[data-testid=artifact-manager] > .q-btn:last-child")
      await page.waitFor("document.querySelector('[aria-label=\"Delete this artifact\"]')")
      await page.click('[aria-label="Delete this artifact"] button:first-of-type')
      await page.waitFor("document.querySelector('[data-testid=artifact-manager]')===null")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-renamed.html")).exists()).toBe(false)
      expect(
        page.errors,
        JSON.stringify({
          artifactRequests: page.requests.filter((url) => url.includes("/artifacts/")),
        }),
      ).toEqual([])
    } finally {
      await browser.close()
    }
  },
)

caseTest.skipIf(skip)(
  "native App artifacts: source restoration and revision-linked requests reach the task agent",
  async () => {
    const browser = await launchChrome(chrome as string, { window: { width: 1440, height: 900 } })
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(caseId())}/${encodeURIComponent("artifacts/welcome.html")}`,
      )
      await page.waitFor("document.querySelector('[data-testid=artifact-page]')")
      await artifactMenu(page, "Compare artboards")
      await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')")
      // The boards draw after the workspace frame does.
      await page.waitFor("document.querySelectorAll('.dc-board').length>=2")
      expect(
        await page.evaluate<number>("document.querySelectorAll('.dc-board').length"),
      ).toBeGreaterThanOrEqual(2)
      await page.click(".dg-zoom .pct")
      expect(
        await page.evaluate<number>("document.documentElement.scrollWidth-innerWidth"),
      ).toBeLessThanOrEqual(1)
      if (process.env.QUALITYLAYER_DOCS_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_DOCS_SHOTS}/canvas.png`,
          await page.screenshot(),
        )
      await page.click('[aria-label="Back to artifact"]')
      await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')===null")
      await artifactMenu(page, "Source and history")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager] label input')")
      await page.type("[data-testid=artifact-manager] label input", "Welcome renamed", {
        replace: true,
      })
      await page.click('[aria-label="Save artifact details"]')
      await page.waitFor(
        `document.querySelector('[data-testid=task-head] h1').textContent.includes(${inCode("Welcome renamed")})`,
      )
      expect(await Bun.file(join(caseDir(), "artifacts/welcome.html")).text()).toContain(
        "Welcome renamed",
      )
      // Saving the details goes on after the name changes: it reads the source and history again and
      // puts the stored source back into the editor, so a source typed before it ends is overwritten
      // and the save stays disabled. The page says "Artifact saved" when it has finished.
      await page.waitFor(
        "document.querySelector('[data-testid=artifact-manager] [role=status]')?.textContent==='Artifact saved'",
      )
      await page.evaluate(SHOW("Source"))
      await page.type(".dm-source", board("Source edited"), { replace: true })
      await page.click('[aria-label="Save artifact source"]')
      await page.waitFor(
        `document.querySelector('[data-testid=task-head] h1').textContent.includes(${inCode("Source edited")})`,
      )
      await page.evaluate(SHOW("History"))
      await page.waitFor("document.querySelector('[data-testid=artifact-restore]')")
      // An earlier version beside the page of now, both in the App's theme.
      await page.evaluate(
        "[...document.querySelectorAll('.dm-history button')].find((each) => each.textContent.trim() === 'Open and compare').click()",
      )
      const plan = join(caseDir(), "01-plan.md")
      const planText = await Bun.file(plan).text()
      for (const theme of ["light", "dark"]) {
        expect(
          await cockpit.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) }),
        ).toMatchObject({ ok: true, config: { theme } })
        // A task save in the same watch batch must still let the App pick up its saved theme.
        await Bun.write(plan, `${planText}\n<!-- Task saved in ${theme} theme -->\n`)
        await page.waitFor(
          `document.documentElement.dataset.theme === ${inCode(theme)} && [...document.querySelectorAll('[data-testid=compare-dialog] iframe')].map(({dataset}) => dataset.theme).join(',') === ${inCode(`${theme},${theme}`)}`,
        )
        if (process.env.QUALITYLAYER_DOCS_SHOTS)
          await Bun.write(
            `${process.env.QUALITYLAYER_DOCS_SHOTS}/history-compare-${theme}.png`,
            await page.screenshot(),
          )
      }
      await page.press("Escape")
      await page.waitFor("document.querySelector('[data-testid=compare-dialog]')===null")
      await page.click("[data-testid=artifact-restore]")
      await page.waitFor(
        `document.querySelector('[data-testid=task-head] h1').textContent.includes(${inCode("Welcome renamed")})`,
      )
      expect(
        await page.evaluate<number>("document.documentElement.scrollWidth-innerWidth"),
      ).toBeLessThanOrEqual(1)
      if (process.env.QUALITYLAYER_DOCS_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_DOCS_SHOTS}/details.png`,
          await page.screenshot(),
        )
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
    await reviewConcurrentEdit()
    await keepOfflineReview()
  },
)

/** The native receiver records what the Real App put in the terminal during Edit and Done. */
async function reviewConcurrentEdit() {
  const fixture = running.getStore()
  if (!fixture) throw new Error("Missing artifact fixture")
  const { repo, id } = fixture
  const [, slug] = id.split("~")
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  const task = ref.ok && slug ? await loadTask(ctx, ref.data, slug) : null
  if (!task || !slug) throw new Error("Missing artifact task")
  const typed = join(repo.root, "artifact-agent-input.txt")
  const session = await startWakeSession(repo, ctx, recordingAgent(repo.root, typed), {
    id,
    runtimeDir: task.runtimeDir,
  })
  const file = encodeURIComponent("artifacts/welcome.html")
  const path = `/api/tasks/${encodeURIComponent(id)}/artifacts/${file}`
  const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const source = await cockpit.json(`${path}/source`)
    const original = String(source.revision)
    await page.goto(
      await pairedUrl(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${file}`,
      ),
    )
    const canvas = page.frameLocator("iframe.dg-frame")
    await webExpect(canvas.getByRole("button", { name: "Choose a project" })).toBeVisible()
    await startEdit(page)
    await canvas.getByRole("button", { name: "Choose a project" }).click()
    await commentHere(page)
    const request = "Name the selected project after checkout."
    await page.getByTestId("quick-ask").getByRole("textbox").fill(request)
    const written = await cockpit.json(`${path}/workspace`, {
      method: "POST",
      body: JSON.stringify({ action: "write", expected: original, html: board("The next draft") }),
    })
    expect(written.ok).toBe(true)
    await webExpect(canvas.getByRole("heading", { name: "The next draft" })).toBeVisible()
    await webExpect(page.getByTestId("edit-count")).toHaveText(/\b1 comment$/)
    await page.getByTestId("edit-done").click()
    await until(() => typedText(typed).includes(request))
    // The comment is saved once the agent has it.
    const saved = async () =>
      (await cockpit.json(`${path}/feedback/review`)).threads as CommentThread[]
    await webExpect.poll(async () => (await saved()).length).toBe(1)
    const [thread] = await saved()
    expect(thread?.comments[0]?.artifactRevision).toBe(original)
    expect(typedText(typed)).not.toContain("Artifact comment IDs")
    expect(typedText(typed)).not.toContain(thread?.id ?? "missing-comment-id")
    const changed = board("The next draft").replace(
      "Plan your first change",
      "Review your first change",
    )
    await Bun.write(join(fixture.dir, "artifacts/welcome.html"), changed)
    const revision = sourceRevision(changed)
    const linked = await repo.run([
      "artifact",
      "comments",
      "welcome",
      "address",
      thread?.id ?? "missing-id",
      "--revision",
      revision,
      "--note",
      "The revision shows the selected project.",
      "--task",
      slug,
    ])
    expect(linked.json.ok).toBe(true)
    await page.getByTestId("artifact-comments").click()
    const panel = page.getByRole("complementary", { name: "Artifact comments" })
    await webExpect(panel.getByText("The revision shows the selected project.")).toBeVisible()
    await webExpect(page.getByRole("button", { name: "Comment 1", exact: true })).toBeVisible()
    await panel.getByRole("button", { name: "Resolve", exact: true }).click()
    await webExpect(panel.getByText("Resolved", { exact: true })).toBeVisible()
    await panel.getByRole("button", { name: "Reopen", exact: true }).click()
    await webExpect(panel.getByText("Reopened", { exact: true })).toBeVisible()
    expect((await cockpit.json(`${path}/feedback/review`)).threads).toEqual([
      expect.objectContaining({
        state: "open",
        comments: [expect.objectContaining({ artifactRevision: original })],
      }),
    ])
  } finally {
    await browser.close()
    await stopWakeSession(ctx, session.id)
  }
}

/** A Done message with no listening App session leaves both the manual edit and the pinned request. */
async function keepOfflineReview() {
  const fixture = running.getStore()
  if (!fixture) throw new Error("Missing artifact fixture")
  const { repo, id } = fixture
  const [, slug] = id.split("~")
  if (!slug) throw new Error("Missing task name")
  const file = encodeURIComponent("artifacts/welcome.html")
  const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.goto(
      await pairedUrl(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${file}`,
      ),
    )
    await startEdit(page)
    const frame = page.frameLocator("iframe.dg-frame")
    await frame.locator("h1").click()
    await page.keyboard.press("End")
    await page.keyboard.type(" by hand")
    await page.keyboard.press("Enter")
    await webExpect(frame.locator("h1")).toHaveText(/ by hand$/)
    await frame.getByRole("button", { name: "Choose a project" }).click()
    await commentHere(page)
    const field = page.getByTestId("quick-ask")
    const remark = `Offline pinned request. ${"Additional context. ".repeat(520)}`.trim()
    await field.getByRole("textbox").fill(remark)
    await field.locator('input[type="file"]').setInputFiles({
      name: "example.zip",
      mimeType: "application/zip",
      buffer: Buffer.from([80, 75, 5, 6, ...Array(18).fill(0)]),
    })
    await page.getByTestId("edit-done").click()
    await webExpect(page.getByTestId("artifact-edit")).toBeVisible()
    const list = await repo.run(["comments", "list", "--task", slug])
    const rows = (list.json.comments ?? []) as CommentThread["comments"]
    const saved = rows.filter((comment) => comment.remark.startsWith("Offline pinned request."))
    expect(saved).toHaveLength(1)
    expect(saved[0]?.remark).toBe(remark)
    expect(saved[0]?.artifactEdits).toContain("by hand")
    expect(saved[0]?.files?.[0]?.name).toBe("example.zip")
    expect(await Bun.file(saved[0]?.files?.[0]?.path ?? "missing.zip").exists()).toBe(true)
    const take = await repo.run(["comments", "take", "--task", slug])
    expect(take.json.comments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: saved[0]?.id, artifactEdits: saved[0]?.artifactEdits }),
      ]),
    )
    expect(take.json.then_do).toContain("--answer")
    const resolve = ["artifact", "comments", "welcome", "resolve", saved[0]?.id ?? ""]
    const unanswered = (await repo.run([...resolve, "--task", slug])).json
    expect(JSON.stringify(unanswered.error)).toContain("needs an answer")
    const archived = await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/archive`, {
      method: "PUT",
      body: JSON.stringify({ archived: true }),
    })
    expect(archived, JSON.stringify(archived)).toMatchObject({ ok: true, archived: true })
    const path = `/api/tasks/${encodeURIComponent(id)}/artifacts/${file}/feedback/review`
    const refused = await cockpit.json(path, {
      method: "POST",
      body: JSON.stringify({ action: "state", id: saved[0]?.id, open: false }),
    })
    expect(refused.ok).toBe(false)
    expect(refused.error).toEqual(
      expect.objectContaining({ message: expect.stringContaining("Restore or reopen this task") }),
    )
  } finally {
    await browser.close()
  }
}
