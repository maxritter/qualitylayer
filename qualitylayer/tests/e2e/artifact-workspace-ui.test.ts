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

/** Every artifact of the task on one canvas, from beside the variations of this one. */
async function openArtboards(page: Parameters<typeof artifactMenu>[0]) {
  await artifactMenu(page, "Try another idea beside it")
  await page.waitFor("document.querySelector('[title=\"Compare artboards\"]')")
  await page.click('[title="Compare artboards"]')
}

caseTest.skipIf(skip)(
  "native artifact controls compare/search, duplicate, rename and delete",
  async () => {
    const browser = await launchChrome(chrome as string, { window: { width: 1440, height: 900 } })
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(caseId())}/${encodeURIComponent("artifacts/welcome.html")}`,
      )
      await page.waitFor("document.querySelector('[data-testid=artifact-page]')")
      await openArtboards(page)
      // The comparison draws a moment after it is chosen; typing does not wait for its field.
      await page.waitFor("document.querySelector('.dc-tools input[type=\"search\"]')")
      await page.waitFor("document.querySelectorAll('.dc-board').length>=2")
      await page.type('.dc-tools input[type="search"]', "A simpler", { replace: true })
      await page.waitFor("document.querySelectorAll('.dc-board').length===1")
      const zoom = "document.querySelector('[aria-label=\"Canvas zoom\"]').textContent"
      const before = await page.evaluate<string>(zoom)
      await page.click('[aria-label="Zoom canvas in"]')
      expect(await page.evaluate<string>(zoom)).not.toBe(before)
      await page.click('[aria-label="Back to artifact"]')
      await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')===null")
      await page.evaluate(
        "[...document.querySelectorAll('[aria-label=\"Artifact view\"] [role=radio]')][0]?.click()",
      )
      await artifactMenu(page, "Duplicate…")
      await page.waitFor("document.querySelector('[data-testid=draft-duplicate] input')")
      await page.type("[data-testid=draft-duplicate] input", "Gui copy", { replace: true })
      await page.click("[data-testid=draft-duplicate] .q-btn.primary")
      await page.waitFor("document.querySelector('[data-testid=draft-duplicate]')===null")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-copy.html")).exists()).toBe(true)
      await page.evaluate(
        `location.hash=${inCode(`#/task/${encodeURIComponent(caseId())}/${encodeURIComponent("artifacts/gui-copy.html")}`)}`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=task-head] h1')?.textContent.includes('Gui copy')",
      )
      await artifactMenu(page, "Rename…")
      await page.waitFor("document.querySelector('[data-testid=rename-artifact] input')")
      await page.type("[data-testid=rename-artifact] input", "gui-renamed", { replace: true })
      await page.click("[data-testid=rename-artifact] .q-btn.primary")
      await page.waitFor("location.hash.includes('gui-renamed')")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-copy.html")).exists()).toBe(false)
      await artifactMenu(page, "Delete…")
      await page.waitFor("document.querySelector('[data-testid=draft-delete]')")
      await page.click("[data-testid=draft-delete] .q-delete-confirm")
      await page.waitFor("document.querySelector('[data-testid=draft-delete]')===null")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-renamed.html")).exists()).toBe(false)
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  },
)

/** Three rounds as versions: an old one is read, compared with the newest, used again and given back. */
async function usesAnOldVersion() {
  const fixture = running.getStore()
  if (!fixture) throw new Error("Missing artifact fixture")
  const { repo, id, dir } = fixture
  const at = ["--task", id.split("~")[1] ?? ""]
  const round = (label: string, words: string) =>
    `<!doctype html><html lang="en"><head><title>Retry</title></head><body style="height:2400px"><section id="a" data-screen-label="1 What happens"><h2>What happens</h2><p>The same</p></section><section id="b" data-screen-label="2 ${label}"><h2>${label}</h2><p>${words}</p></section></body></html>`
  const page = join(dir, "artifacts/retry.html")
  for (const [label, words] of [
    ["One key", "Sent once"],
    ["A row lock", "Locked while it is paid"],
    ["An outbox", "Written first, then sent"],
  ] as const) {
    await Bun.write(page, round(label, words))
    const shown = await repo.run(["artifact", "show", "retry", "--changed", `Drew ${label}`, ...at])
    expect(shown.json.ok).toBe(true)
  }
  const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
  try {
    const app = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const file = encodeURIComponent("artifacts/retry.html")
    await app.goto(
      await pairedUrl(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${file}`,
      ),
    )
    const number = app.getByTestId("artifact-versions")
    await webExpect(number).toHaveText("v3")
    await number.click()
    await app.getByRole("button", { name: /Drew One key/ }).click()
    await webExpect(app.getByText("Version 1 of 3")).toBeVisible()
    await webExpect(
      app.frameLocator("iframe[title='Version 1']").getByText("Sent once"),
    ).toBeVisible()
    await app.getByRole("button", { name: "Compare with version 3" }).click()
    const line = app.getByRole("toolbar", { name: "Compare versions" })
    await webExpect(line).toContainText("One key → An outbox")
    await webExpect(line).toContainText("1 of 1")
    await app.getByRole("radio", { name: "Slider" }).click()
    await webExpect(app.getByRole("slider", { name: "Move between v1 and v3" })).toBeVisible()
    await line.getByRole("button", { name: "Close" }).click()
    await app.getByRole("button", { name: "Use this version" }).click()
    await webExpect(number).toHaveText("v4")
    expect(await Bun.file(page).text()).toContain("Sent once")
    await app.getByRole("button", { name: "Undo" }).click()
    await webExpect(number).toHaveText("v3")
    await webExpect.poll(() => Bun.file(page).text()).toContain("Written first")
    // Another session gives the versions other numbers: what is on the screen is what is used.
    await number.click()
    await app.getByRole("button", { name: /Drew One key/ }).click()
    await webExpect(app.getByText("Version 1 of 3")).toBeVisible()
    await Bun.write(join(dir, "artifacts/before.html"), round("Nothing", "Sent again and again"))
    await repo.run(["artifact", "show", "before", ...at])
    expect((await repo.run(["artifact", "join", "retry", "before", ...at])).json.ok).toBe(true)
    await webExpect(app.getByText("Version 2 of 4")).toBeVisible()
    await webExpect(
      app.frameLocator("iframe[title='Version 2']").getByText("Sent once"),
    ).toBeVisible()
    await app.getByRole("button", { name: "Use this version" }).click()
    await webExpect(number).toHaveText("v5")
    expect(await Bun.file(page).text()).toContain("Sent once")
    // Its Undo takes back this use, not the one another session makes after it.
    await repo.run(["artifact", "restore", "retry", "--revision", "v3", ...at])
    await app.getByRole("button", { name: "Undo" }).last().click()
    await webExpect(app.getByText("Nothing was undone")).toBeVisible()
    expect(await Bun.file(page).text()).toContain("Locked while it is paid")
  } finally {
    await browser.close()
  }
}

caseTest.skipIf(skip)(
  "native App artifacts: versions, and revision-linked requests reach the task agent",
  async () => {
    await reviewConcurrentEdit()
    // Its commands count as the agent at work, so it comes after the one that types to it.
    await usesAnOldVersion()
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
    // What is being written about stays; the newer page only says that it is there.
    await webExpect(page.getByRole("button", { name: "Show it" })).toBeVisible()
    await webExpect(canvas.getByRole("heading", { name: "Welcome" })).toBeVisible()
    await webExpect(page.getByTestId("quick-ask").getByRole("textbox")).toHaveValue(request)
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
