// What the App does with an artifact, by command: export it, look at an earlier version, find it in
// every project and in Recently deleted, keep some of its pages, and carry on a comment thread.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { needsLicence } from "../../src/cli/licence-gate.ts"
import { checkCanvasNote } from "../../src/core/artifact/canvas-note.ts"
import type { CanvasDocument } from "../../src/core/artifact/canvas-types.ts"
import { setArtifactThreadState } from "../../src/core/artifact/feedback.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { findChrome } from "../../src/server/render.ts"

const SESSION = "artifact-app-actions"
const WORDS = "Two words are enough"
let root = ""
let ctx: Ctx
let taskCtx: Ctx
let task: Task

type Data = Record<string, never>
async function run(at: Ctx, ...args: string[]): Promise<Data> {
  const result = await artifactCmd(at, args)
  if (!result.ok) throw Error(result.error.message)
  return result.data as Data
}
async function refused(at: Ctx, ...args: string[]): Promise<string> {
  const result = await artifactCmd(at, args)
  return result.ok ? "accepted" : result.error.message
}
const file = (name: string) => Bun.file(join(root, name))

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "ql-artifact-actions-")))
  const env = {
    HOME: root,
    QUALITYLAYER_HOME: join(root, "state"),
    PATH: process.env.PATH,
    QUALITYLAYER_AGENT: "claude-code",
    CLAUDE_CODE_SESSION_ID: SESSION,
  }
  ctx = realCtx({ cwd: root, env })
  await ctx.git.run(root, ["init", "-q"])
  const dir = join(root, "docs/artifacts/visits")
  await mkdir(dir, { recursive: true })
  await Bun.write(
    join(dir, "index.html"),
    '<!doctype html><html><head><title>Visits</title></head><body><main id="list"><p data-ql-state="Empty">First words</p><p data-ql-state="Full">Three visits</p></main></body></html>',
  )
  await Bun.write(
    join(dir, "detail.html"),
    "<!doctype html><html><head><title>Detail</title></head><body><h1>Detail page</h1></body></html>",
  )
  await mkdir(join(root, ".claude/projects/fixture"), { recursive: true })
  await Bun.write(
    join(root, ".claude/projects/fixture", `${SESSION}.jsonl`),
    `${JSON.stringify({ type: "user", sessionId: SESSION, timestamp: "2026-10-19T07:00:01Z", message: { role: "user", content: WORDS } })}\n`,
  )
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw Error(repo.error.message)
  task = await createTask(ctx, repo.data, "Book a visit", { type: "chat" })
  taskCtx = realCtx({ cwd: root, env: { ...env, QUALITYLAYER_TASK: task.slug } })
})
afterAll(() => rm(root, { recursive: true, force: true }))

test("an export holds the page, state or pages asked for, and never replaces a file", async () => {
  const one = await run(ctx, "export", "visits", "--format", "html", "--state", "Full")
  expect(one).toMatchObject({ path: join(root, "visits.html"), pages: ["Visits"] })
  const html = await file("visits.html").text()
  expect(html).toContain("Three visits")
  expect(html).not.toContain("First words")
  expect(await refused(ctx, "export", "visits", "--format", "html")).toContain("already exists")

  const all = await run(ctx, "export", "visits", "--all-pages", "--out", "all.html")
  expect(all).toMatchObject({ format: "html", pages: ["Visits", "Detail"] })
  expect(await file("all.html").text()).toContain("Detail page")

  // The plain command stays the page's own HTML.
  const plain = await run(ctx, "export", "visits", "--out", "plain.html")
  expect(plain).toMatchObject({ file: "docs/artifacts/visits/index.html" })
})

test("an export refuses what it cannot make before it draws anything", async () => {
  const say = (...args: string[]) => refused(ctx, "export", "visits", ...args)
  expect(await say("--format", "gif")).toContain("html, pdf or png")
  expect(await say("--all-pages", "--page", "detail")).toContain("without --page")
  expect(await say("--format", "png", "--all-pages", "--out", "x.png")).toContain(".zip")
  expect(await say("--format", "html", "--page", "gone", "--out", "n.html")).toContain("no page")
  expect(await say("--format", "html", "--state", "Nope", "--out", "n.html")).toContain("state")
  expect(await say("--format", "html", "--colour")).toContain("usage:")
  expect(await file("n.html").exists()).toBe(false)
})

test.skipIf(findChrome((name) => process.env[name]) === null)(
  "PDF holds every page, and several pictures become one ZIP",
  async () => {
    await run(ctx, "export", "visits", "--format", "pdf", "--all-pages", "--out", "all.pdf")
    expect((await file("all.pdf").text()).startsWith("%PDF")).toBe(true)
    await run(ctx, "export", "visits", "--format", "png", "--all-pages", "--out", "all.zip")
    expect((await file("all.zip").text()).startsWith("PK")).toBe(true)
  },
  60_000,
)

test("an earlier version is read by its history id and nothing is restored", async () => {
  const source = join(root, "docs/artifacts/visits/index.html")
  await run(ctx, "show", "visits", "--changed", "first")
  const shown = await Bun.file(source).text()
  await Bun.write(source, shown.replace("First words", "Second words"))
  await run(ctx, "show", "visits", "--changed", "second")
  const now = await Bun.file(source).text()
  const history = (await run(ctx, "history", "visits")) as unknown as {
    revisions: [{ id: string }, { id: string }]
  }
  const id = history.revisions[1].id

  const seen = await run(ctx, "inspect", "visits", "--revision", id)
  expect(seen).toMatchObject({ id, html: expect.stringContaining("First words") })
  await run(ctx, "pull", "visits", "--revision", id, "--out", "old.html")
  expect(await file("old.html").text()).toContain("First words")
  expect(await Bun.file(source).text()).toBe(now)

  expect(await refused(ctx, "inspect", "visits", "--revision", "123")).toContain("No such revision")
  expect(await refused(ctx, "inspect", "visits", "--revision")).toContain("artifact history")
  // A version belongs to its own page.
  expect(await refused(ctx, "inspect", "visits", "--page", "detail", "--revision", id)).toContain(
    "No such revision",
  )
})

test("keep takes a name and pages, and refuses a page the artifact does not have", async () => {
  expect(await refused(ctx, "keep", "visits", "--to", "bad", "--pages", "gone")).toContain("belong")
  const kept = await run(ctx, "keep", "visits", "--to", "visit-detail", "--pages", "detail")
  expect(kept).toMatchObject({ name: "visit-detail", files: 2 })
  const folder = ".qualitylayer/artifacts/visit-detail"
  expect(await file(`${folder}/detail.html`).exists()).toBe(true)
  expect(await file(`${folder}/index.html`).exists()).toBe(false)
})

test("a kept task draft drafts on what it became, unless it stays here or builds on something", async () => {
  await run(taskCtx, "new", "sketch")
  const draft = join(task.dir, "artifacts/sketch.html")
  const local = await run(taskCtx, "keep", "sketch", "--to", "sketch-here", "--only-here")
  expect(local.where).toBe("mac" as never)
  expect(await Bun.file(draft).text()).not.toContain("ql:draft-on")
  const kept = await run(taskCtx, "keep", "sketch", "--to", "sketch-kept")
  expect(String(kept.message)).toContain("now drafts on it")
  expect(await Bun.file(draft).text()).toContain('content="sketch-kept/index.html"')
  const again = await run(taskCtx, "keep", "sketch", "--to", "sketch-again")
  expect(String(again.message)).toContain("stays as it is")
  expect(await Bun.file(draft).text()).toContain('content="sketch-kept/index.html"')
})

test("the inventory names every project's artifacts and what is recently deleted", async () => {
  await run(taskCtx, "new", "home")
  type Listed = { projects: { artifacts?: Data[]; deleted?: Data[] }[] }
  const all = (await run(ctx, "list", "--all")) as unknown as Listed
  expect(all.projects.flatMap((each) => each.artifacts ?? [])).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "visit-detail", scope: "lasting" }),
      expect.objectContaining({ name: "visits", scope: "project" }),
      expect.objectContaining({ name: "home", scope: "task", task: task.slug }),
    ]),
  )
  const old = await run(ctx, "new", "old-idea", "--project")
  await run(ctx, "delete", "old-idea", "--project", "--if-match", String(old.revision))
  const gone = (await run(ctx, "list", "--deleted")) as unknown as Listed
  const row = gone.projects.flatMap((each) => each.deleted ?? [])
  expect(row).toEqual([expect.objectContaining({ name: "old-idea", scope: "project" })])
  // The command it names brings the draft back.
  const restore = String((row[0] as Record<string, unknown>).restore)
    .split(" ")
    .slice(2)
  await run(ctx, ...restore)
  expect(await file("docs/artifacts/old-idea.html").exists()).toBe(true)
  expect(await refused(ctx, "list", "--all", "--project")).toContain("every project")
  expect(await refused(ctx, "list", "--everything")).toContain("usage:")
})

test("a reply and a reopen need the person's own words", async () => {
  await artifactCmd(taskCtx, ["new", "home"])
  const comments = (...args: string[]) => ["comments", "home", ...args]
  const added = await run(taskCtx, "comments", "add", "home", "--asked", WORDS)
  const { id } = added.comment as unknown as { id: string }

  expect(await refused(taskCtx, ...comments("reply", id))).toContain("--asked")
  expect(await refused(taskCtx, ...comments("reply", id, "--asked", "Not theirs"))).toContain(
    "exactly as they typed it",
  )
  const replied = await run(taskCtx, ...comments("reply", id, "--asked", WORDS))
  expect((replied.thread as unknown as { comments: unknown[] }).comments).toHaveLength(2)

  await setArtifactThreadState(taskCtx, task, "artifacts/home.html", id, false)
  const resolved = await run(taskCtx, ...comments("--resolved"))
  expect(resolved.resolved).toMatchObject([{ id, state: "resolved" }])
  expect(await refused(taskCtx, ...comments("reply", id, "--asked", WORDS))).toContain("Reopen")
  expect(await refused(taskCtx, ...comments("reopen", id))).toContain("--asked")
  const reopened = await run(taskCtx, ...comments("reopen", id, "--asked", WORDS))
  expect(reopened.thread).toMatchObject({ id, state: "open" })
  expect(await refused(taskCtx, ...comments("reopen", "c-none", "--asked", WORDS))).toContain(
    "No comment",
  )
})

test("Use in Plan checks its options and needs the work licence", async () => {
  const canvas = (...args: string[]) => refused(ctx, "canvas", "visits", ...args)
  expect(await canvas("--use-in-plan")).toContain("--frame <frame>")
  expect(await canvas("--frame", "main")).toContain("--use-in-plan")
  expect(await canvas("--use-in-plan", "--frame", "gone")).toContain("design view")
  expect(await canvas("--use-in-plan", "--frame", "main", "--theme", "blue")).toContain("usage:")
  expect(needsLicence("artifact", ["canvas", "visits", "--use-in-plan"])).toBe(true)
  expect(needsLicence("artifact", ["canvas", "visits"])).toBe(false)
  expect(needsLicence("artifact", ["export", "visits", "--format", "pdf"])).toBe(false)
})

test.skipIf(findChrome((name) => process.env[name]) === null)(
  "Use in Plan saves the view and replies with the marker a Plan takes",
  async () => {
    await artifactCmd(taskCtx, ["new", "home"])
    const kept = await run(taskCtx, "canvas", "home", "--use-in-plan", "--frame", "main")
    expect(kept.reference).toBe(`<!-- ql:artifact ${kept.file} -->\n<!-- /ql:artifact -->` as never)
    expect(await Bun.file(join(task.dir, String(kept.file))).exists()).toBe(true)
  },
  60_000,
)

test("an assigned agent may add a note where the request covers a whole view", () => {
  const doc = { revision: "0", frames: [], links: [] } as unknown as CanvasDocument
  const grant = {
    scope: "project" as const,
    owner: "example",
    file: "docs/artifacts/visits.html",
    layoutRevision: "0",
    generation: 1,
    session: "s",
    sequence: 1,
    at: 0,
  }
  const view = { frame: "main", source: "original", sourceRevision: "a".repeat(64) }
  const note = { kind: "note", expected: "0", text: "Shorter" }
  const check =
    (more: object, op = note) =>
    () =>
      checkCanvasNote({ ...grant, targets: [], ...more }, doc, op)
  expect(check({ own: true })).not.toThrow()
  expect(check({ targets: [view] })).not.toThrow()
  expect(check({ targets: [{ ...view, element: "el-1" }] })).toThrow("does not cover")
  expect(check({})).toThrow("does not cover")
  expect(check({ own: true }, { ...note, expected: "older" })).toThrow("canvas changed")
})
