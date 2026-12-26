// The request handler, in process, over the files a real task left behind.
// The guard is covered in guard.test.ts; here every request is a good citizen
// unless the test says otherwise.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { COMMENTABLE_FILES, NAMES } from "../../src/core/docs/names.ts"
import { recordBuildStart, recordSliceCommit } from "../../src/core/git/build-start.ts"
import { resolveRepo, taskRuntimeDir } from "../../src/core/paths.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { MACHINE_FRAME_SOURCES } from "../../src/server/machines/store.ts"
import type { Hub as HubType } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { cardsOfSlices } from "../helpers/fixtures.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41999
const BASE = `http://127.0.0.1:${PORT}`

let repo: TmpRepo
let ctx: Ctx
let hub: HubType
let handle: (request: Request) => Promise<Response>
let taskId = ""

function call(path: string, init: RequestInit = {}, token: string | null = TOKEN) {
  const headers: Record<string, string> = { host: `127.0.0.1:${PORT}`, origin: BASE }
  if (token !== null) headers["x-qualitylayer-token"] = token
  return handle(new Request(`${BASE}${path}`, { ...init, headers }))
}

async function data(path: string, init: RequestInit = {}) {
  const response = await call(path, init)
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

/** The task waiting at its Plan, as the workflow's records know it. */
async function waitingTask() {
  const repoRef = await resolveRepo(ctx)
  if (!repoRef.ok) throw new Error(repoRef.error.message)
  const task = await loadTask(ctx, repoRef.data, decodeURIComponent(taskId).split("~")[1] ?? "")
  if (task === null) throw new Error("the waiting task is gone")
  return task
}

/**
 * A real commit of these files, registered for the task as `commit slice` registers one: the
 * workflow owns what it holds. Returns what forgets the registration (the commit stays).
 */
async function commitAsWorkflowOwn(files: Record<string, string>) {
  const task = await waitingTask()
  for (const [path, text] of Object.entries(files)) await Bun.write(join(repo.repo, path), text)
  await repo.git(["add", ...Object.keys(files)])
  await repo.git(["commit", "--quiet", "-m", "a slice of the build"])
  await recordSliceCommit(ctx, task, (await repo.git(["rev-parse", "HEAD"])).trim())
  return () => rm(join(task.runtimeDir, "slice-commits.json"), { force: true })
}

beforeAll(async () => {
  // The handler embeds the SPA bundle, which the build writes.
  await ensureBuilt()
  repo = await tmpRepo()
  // A task waiting at its one planning gate, the Plan.
  const left = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
  expect(left.final.json.left).toBe(true)

  ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  hub = new Hub()
  handle = signedIn(createHandler(admitted(ctx), { port: PORT, token: TOKEN }, hub), TOKEN)

  const listed = await data("/api/tasks")
  taskId = encodeURIComponent((listed.body.tasks as { id: string }[])[0]?.id ?? "")
}, 120_000)

afterAll(() => {
  repo?.cleanup()
})

describe("the shell", () => {
  test("is served without a token, with a CSP that names no foreign origin", async () => {
    const response = await call("/", {}, null)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("text/html")
    const csp = response.headers.get("content-security-policy") ?? ""
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("connect-src 'self'")
    // The only origins it names are this computer's own machine listeners (loopback, frames only).
    const framed = csp.split("; ").find((directive) => directive.startsWith("frame-src ")) ?? ""
    expect(framed.split(" ").filter((source) => source.startsWith("http"))).toEqual(
      MACHINE_FRAME_SOURCES.split(" "),
    )
    expect(MACHINE_FRAME_SOURCES.split(" ").every((s) => s.startsWith("http://127.0.0.1:"))).toBe(
      true,
    )
    expect(csp.replace(framed, "")).not.toContain("http")
    expect(await response.text()).toContain('<div id="root">')
  })

  test("tells the page whether this machine has the App, so a link can hand over to it", async () => {
    const shell = async () => (await (await call("/", {}, null)).text()).match(/<html[^>]*>/)?.[0]
    expect(await shell()).not.toContain("data-app")
    const pointer = join(ctx.home, "app.json")
    await ctx.fs.writeFile(
      pointer,
      `${JSON.stringify({ cli: "/x/qualitylayer-cli", version: "12.0.0" })}\n`,
    )
    try {
      expect(await shell()).toContain('data-app="1"')
    } finally {
      await ctx.fs.remove(pointer)
    }
  })

  test("any unknown page path is the SPA; the bundle is JavaScript and CSS", async () => {
    expect((await call("/anything/else", {}, null)).status).toBe(200)
    const js = await call("/app.js", {}, null)
    expect(js.headers.get("content-type")).toContain("text/javascript")
    expect((await js.text()).length).toBeGreaterThan(100_000)
    const css = await call("/app.css", {}, null)
    expect(css.headers.get("content-type")).toContain("text/css")
    expect(await css.text()).toContain("[data-theme")
  })
})

describe("the API", () => {
  test("refuses a call without the token", async () => {
    expect((await call("/api/tasks", {}, null)).status).toBe(401)
    expect((await call("/stream", {}, null)).status).toBe(401)
  })

  test("lists projects and tasks; the waiting task needs a review", async () => {
    const projects = await data("/api/projects")
    expect(projects.body.projects as unknown[]).toHaveLength(1)
    const listed = await data("/api/tasks")
    const task = (listed.body.tasks as Record<string, unknown>[])[0]
    expect(task?.action).toBe("review")
    expect(task?.stage).toBe("plan")
    expect(task?.type).toBe("feature")
    // The scripted agent says no override words unless a test gives it some.
    expect(task?.overrides).toEqual([])
    expect(task?.gate).toMatchObject({ target: "01-plan.md" })
    const scoped = await data("/api/tasks?project=no-such-project")
    expect(scoped.body.tasks as unknown[]).toHaveLength(0)
  })

  test("task detail carries documents, the gate, comments and events", async () => {
    const detail = await data(`/api/tasks/${taskId}`)
    expect(detail.status).toBe(200)
    const task = detail.body.task as Record<string, unknown>
    const docs = task.docs as { name: string; label: string; exists: boolean }[]
    // One document per step, each holding its working sections.
    expect(docs.map((d) => d.label)).toEqual(["Plan", "Implement", "Verify"])
    expect(docs.map((d) => d.name)).toEqual([...COMMENTABLE_FILES])
    expect(docs.find((d) => d.name === "01-plan.md")?.exists).toBe(true)
    expect(docs.find((d) => d.name === "02-implement.md")?.exists).toBe(false)
    expect(task.showMe).toEqual([])
    expect(task.evidence).toEqual([])
    // The cards are written by the build session after the approval: no slices to draw yet.
    expect(task.timeline).toBeNull()
    // What the scaling rules applied (the fixture Plan marks a slice risky, which calls the
    // second opinion); no Implement prompt before the approval.
    expect(task.flow).toMatchObject({ light: false })
    expect(task.implementStart).toBeNull()
    expect((task.gate as { decision: string }).decision).toBe("pending")
    expect(Array.isArray(task.events)).toBe(true)
  })

  test("a task carries the file of every role, so the App never spells a name", async () => {
    const detail = await data(`/api/tasks/${taskId}`)
    const task = detail.body.task as {
      slug: string
      projectName: string
      files: { role: string; name: string; step: string; path: string; exists: boolean }[]
    }
    const file = (role: string) => task.files.find((f) => f.role === role)
    expect(file("plan")).toEqual({
      role: "plan",
      name: "01-plan.md",
      step: "plan",
      path: `${task.projectName}/docs/plans/${task.slug}/01-plan.md`,
      exists: true,
    })
    expect(file("implement")).toMatchObject({
      name: NAMES.implement,
      step: "implement",
      exists: false,
    })
    const verify = file("verify")
    expect(verify).toMatchObject({ name: NAMES.verify, step: "verify" })
    expect(verify?.path).toBe(`${task.projectName}/docs/plans/${task.slug}/03-verify.md`)
    // Three steps: no Discuss, Research, Outline or Review file, and no diagnosis.
    expect(task.files.map((f) => f.role)).toEqual(["plan", "implement", "verify"])
  })

  test("a document comes with its validation report", async () => {
    const doc = await data(`/api/tasks/${taskId}/doc/01-plan.md`)
    expect(doc.status).toBe(200)
    expect(String(doc.body.markdown)).toContain("# ")
    expect((doc.body.validation as { valid: boolean }).valid).toBe(true)
  })

  test("validating a Mermaid document in the server leaves the runtime's Response alone", async () => {
    // The parser needs a DOM shim, which would replace Response; Bun.serve rejects a foreign one.
    const native = Response
    const dir = join(repo.repo, "docs", "plans", decodeURIComponent(taskId).split("~")[1] ?? "")
    const details = await Bun.file(join(dir, "01-plan.md")).text()
    await Bun.write(
      join(dir, "01-plan.md"),
      `${details.trimEnd()}\n\n\`\`\`mermaid\nflowchart LR\n  a --> b\n\`\`\`\n`,
    )
    const response = await call(`/api/tasks/${taskId}/doc/01-plan.md`)
    expect(Response).toBe(native)
    expect(response).toBeInstanceOf(native)
    const body = (await response.json()) as { validation: { valid: boolean } }
    expect(body.validation.valid).toBe(true)
    await Bun.write(join(dir, "01-plan.md"), details)
  })

  test("only task documents and task artifacts can be read", async () => {
    expect((await data(`/api/tasks/${taskId}/doc/..%2F..%2FREADME.md`)).status).toBe(400)
    expect((await data(`/api/tasks/${taskId}/doc/notes.txt`)).status).toBe(400)
    expect((await data(`/api/tasks/${taskId}/doc/02-implement.md`)).status).toBe(404)
    expect((await data(`/api/tasks/${taskId}/artifact/..%2F..%2Fsecret.html`)).status).toBe(400)
    expect((await data(`/api/tasks/${taskId}/artifact/artifacts%2Fmissing.html`)).status).toBe(404)
    expect((await data(`/api/tasks/${taskId}/artifact/flow.html`)).status).toBe(400)
    expect((await data("/api/tasks/nope~nothing")).status).toBe(404)
  })

  test("a task folder that still holds the retired hand-over files reads as any other task", async () => {
    const [project = "", slug = ""] = decodeURIComponent(taskId).split("~")
    const runtime = taskRuntimeDir(ctx, project, slug)
    const records = join(repo.repo, "docs", "plans", slug, "records")
    const old = [
      join(runtime, "handover.json"),
      join(runtime, "handover-attested.json"),
      join(records, "approval.json"),
      join(records, "approved-plan.md"),
    ]
    try {
      await ctx.fs.mkdir(runtime)
      await ctx.fs.writeFile(
        old[0] as string,
        JSON.stringify({
          role: "engineer",
          by: { name: "Anna", email: "a@x.test" },
          at: 1,
          branch: "ql/x",
          state: "handed",
          claimed: true,
        }),
      )
      await ctx.fs.writeFile(old[1] as string, JSON.stringify({ text: "yes", at: 1 }))
      await Bun.write(old[2] as string, "{ not json, and nothing reads it")
      await Bun.write(old[3] as string, "# the Plan as approved elsewhere\n")
      const detail = await data(`/api/tasks/${taskId}`)
      expect(detail.status).toBe(200)
      const task = detail.body.task as Record<string, unknown>
      expect(task.slug).toBe(slug)
      expect("handover" in task).toBe(false)
      expect((await data("/api/tasks")).status).toBe(200)
    } finally {
      for (const file of old) await rm(file, { force: true })
    }
  })

  test("the task names the files of agents/ for the Files tab's Records row", async () => {
    const [, slug = ""] = decodeURIComponent(taskId).split("~")
    const folder = join(repo.repo, "docs", "plans", slug, "agents")
    const note = join(folder, "99-test-note.md")
    await mkdir(folder, { recursive: true })
    await Bun.write(note, "# a note\n")
    try {
      const task = (await data(`/api/tasks/${taskId}`)).body.task as { agents?: string[] }
      expect(task.agents).toEqual((await readdir(folder)).sort())
      expect(task.agents).toContain("99-test-note.md")
    } finally {
      await rm(note, { force: true })
    }
  })

  test("the complete diff route serves the workflow's own files and refuses every other path", async () => {
    const forget = await commitAsWorkflowOwn({
      "src/main.ts": "console.log('changed')\n",
      "src/new-review.ts": "export const review = 'all lines'\n",
    })
    // Edits no recorded commit or saved edit of this workflow holds: a tracked file and a new one.
    await Bun.write(join(repo.repo, "scripts", "build.ts"), "// edited by hand\n")
    await Bun.write(join(repo.repo, "src", "unowned.ts"), "export const unowned = 1\n")
    try {
      const combined = await data(`/api/tasks/${taskId}/changes`)
      expect(combined.status).toBe(200)
      const change = combined.body.changes as {
        files: { path: string; additions: number; deletions: number }[]
        changeScope: { pending: { path: string; reason: string }[] }
      }
      // Only what the workflow owns is listed, with its counts, whatever stage the task is in.
      expect(change.files.map((file) => file.path).sort()).toEqual([
        "src/main.ts",
        "src/new-review.ts",
      ])
      expect(change.files.find((file) => file.path === "src/main.ts")).toMatchObject({
        additions: 1,
        deletions: 1,
      })
      expect(change.files.find((file) => file.path === "src/new-review.ts")).toMatchObject({
        additions: 1,
        deletions: 0,
      })
      expect("untracked" in change).toBe(false)
      const pending = change.changeScope.pending.map((row) => row.path)
      expect(pending).not.toContain("src/unowned.ts")
      expect(pending).not.toContain("scripts/build.ts")
      const changed = await data(`/api/tasks/${taskId}/changes/file?path=src%2Fmain.ts`)
      expect(changed.status).toBe(200)
      expect(String(changed.body.diff)).toContain("+console.log('changed')")
      const added = await data(`/api/tasks/${taskId}/changes/file?path=src%2Fnew-review.ts`)
      expect(added.status).toBe(200)
      expect(String(added.body.diff)).toContain("+export const review = 'all lines'")
      const refused = (path: string) => data(`/api/tasks/${taskId}/changes/file?path=${path}`)
      expect((await refused("README.md")).status).toBe(400)
      expect((await refused("..%2F..%2Fsecret")).status).toBe(400)
      expect((await refused("src%2Funowned.ts")).status).toBe(400)
      expect((await refused("scripts%2Fbuild.ts")).status).toBe(400)
    } finally {
      await forget()
      await rm(join(repo.repo, "src", "unowned.ts"), { force: true })
      await repo.git(["checkout", "--quiet", "--", "scripts/build.ts"])
    }
  })

  test("the changes so far leave out what was already dirty when the build began, which the build's saved baseline says", async () => {
    const task = await waitingTask()
    const dirty = "src/dirty-before-the-build.ts"
    const written = "src/written-by-the-build.ts"
    const reason = "Present before this build; not attributed to this workflow."
    type View = {
      files: { path: string; additions: number; deletions: number }[]
      changeScope: { pending: { path: string; reason: string }[] }
    }
    const view = async () => (await data(`/api/tasks/${taskId}/changes`)).body.changes as View
    let forget: (() => Promise<void>) | undefined
    try {
      await Bun.write(join(repo.repo, dirty), "export const before = 1\n")
      // No baseline: the build has not begun, and the workflow owns nothing of this file.
      const early = await view()
      expect(early.files).toEqual([])
      expect(early.changeScope.pending.find((row) => row.path === dirty)).toBeUndefined()
      // The first `next` into Implement saves what the checkout holds; the build then commits its file.
      expect(await recordBuildStart(ctx, task)).not.toBeNull()
      forget = await commitAsWorkflowOwn({ [written]: "export const during = 1\n" })
      const shown = await view()
      expect(shown.files.map((file) => file.path)).toEqual([written])
      expect(shown.files[0]).toMatchObject({ additions: 1, deletions: 0 })
      expect(shown.changeScope.pending).toContainEqual({ path: dirty, reason })
      expect(shown.changeScope.pending.find((row) => row.path === written)).toBeUndefined()
      const page = await data(
        `/api/tasks/${taskId}/changes/file?path=src%2Fdirty-before-the-build.ts`,
      )
      expect(page.status).toBe(400)
    } finally {
      await forget?.()
      await rm(join(task.runtimeDir, "build-start.json"), { force: true })
      await rm(join(repo.repo, dirty), { force: true })
    }
  })

  test("an artifact is returned as data, never as a page", async () => {
    const dir = join(repo.repo, "docs", "plans", decodeURIComponent(taskId).split("~")[1] ?? "")
    await Bun.write(join(dir, "artifacts", "flow.html"), "<!doctype html><p>flow</p>")
    const response = await call(`/api/tasks/${taskId}/artifact/artifacts%2Fflow.html`)
    expect(response.headers.get("content-type")).toContain("application/json")
    expect(((await response.json()) as { html: string }).html).toContain("<p>flow</p>")
  })

  test("a show-me page is listed with the task and read like an artifact", async () => {
    const dir = join(repo.repo, "docs", "plans", decodeURIComponent(taskId).split("~")[1] ?? "")
    await Bun.write(join(dir, "artifacts", "show-me-the-flag-flow.html"), "<!doctype html><p>f</p>")
    const detail = await data(`/api/tasks/${taskId}`)
    expect((detail.body.task as { showMe: unknown }).showMe).toEqual([
      { name: "show-me-the-flag-flow.html", title: "the flag flow" },
    ])
    const page = await data(`/api/tasks/${taskId}/artifact/show-me-the-flag-flow.html`)
    expect(String(page.body.html)).toContain("<p>f</p>")
  })

  test("evidence comes back as data: images as base64, the rest as text", async () => {
    const dir = join(repo.repo, "docs", "plans", decodeURIComponent(taskId).split("~")[1] ?? "")
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await Bun.write(join(dir, "evidence", "it1-screen.png"), png)
    await Bun.write(join(dir, "evidence", "it1-oracle.txt"), "1.4.0\n")
    const detail = await data(`/api/tasks/${taskId}`)
    expect((detail.body.task as { evidence: string[] }).evidence).toEqual([
      "it1-oracle.txt",
      "it1-screen.png",
    ])
    const image = await data(`/api/tasks/${taskId}/evidence/it1-screen.png`)
    expect(image.body.evidence).toEqual({
      name: "it1-screen.png",
      kind: "image",
      type: "image/png",
      base64: Buffer.from(png).toString("base64"),
    })
    const text = await data(`/api/tasks/${taskId}/evidence/it1-oracle.txt`)
    expect(text.body.evidence).toEqual({ name: "it1-oracle.txt", kind: "text", text: "1.4.0\n" })
    expect((await data(`/api/tasks/${taskId}/evidence/..%2F01-plan.md`)).status).toBe(400)
    expect((await data(`/api/tasks/${taskId}/evidence/missing.png`)).status).toBe(404)
  })

  test("comments are stored as drafts for the open gate's document", async () => {
    const put = await data(`/api/tasks/${taskId}/comments`, {
      method: "PUT",
      body: JSON.stringify({ doc: "01-plan.md", comments: [{ quote: "q", remark: "r" }] }),
    })
    expect(put.status).toBe(200)
    expect((put.body.comments as { remark: string }[])[0]?.remark).toBe("r")
    const bad = await data(`/api/tasks/${taskId}/comments`, {
      method: "PUT",
      body: JSON.stringify({ comments: "nope" }),
    })
    expect(bad.status).toBe(400)
  })

  test("a comment on a document the task does not have is refused", async () => {
    const put = (doc: string) =>
      data(`/api/tasks/${taskId}/comments`, {
        method: "PUT",
        body: JSON.stringify({ doc, comments: [{ quote: "q", remark: "r" }] }),
      })
    expect((await put("99-nope.md")).status).toBe(400)
    // The three step files, each with its working sections, and the two views that take remarks are kept.
    for (const doc of [...COMMENTABLE_FILES, "final", "build"]) {
      expect((await put(doc)).status).toBe(200)
    }
    // A name the flow does not have is not one of this task's.
    for (const doc of [
      "02-design.md",
      "08-extra.md",
      "notes.md",
      "01-discuss.md",
      "07-review.md",
    ]) {
      expect((await put(doc)).status).toBe(400)
    }
  })

  test("helper and judge models per agent and the second opinion's models are stored; anything else is refused", async () => {
    const put = (patch: unknown) =>
      data("/api/config", { method: "PUT", body: JSON.stringify(patch) })
    const saved = await put({
      models: { codex: { helpers: "session" }, "claude-code": { judge: "sonnet" } },
      secondOpinion: { models: { "claude-code": "opus" } },
    })
    expect(saved.status).toBe(200)
    const config = saved.body.config as {
      models: Record<string, { helpers: string; judge: string }>
      secondOpinion: {
        enabled: boolean
        agent: string
        plan: string
        change: string
        models: Record<string, string>
      }
    }
    expect(config.models.codex?.helpers).toBe("session")
    expect(config.models["claude-code"]?.judge).toBe("sonnet")
    expect(config.secondOpinion).toEqual({
      enabled: false,
      agent: "auto",
      plan: "risky",
      change: "risky",
      ...{ reviewers: DEFAULT_CONFIG.secondOpinion.reviewers },
      models: {
        "claude-code": "opus",
        codex: "gpt-6.3-astra",
        pi: "openai/gpt-6.3-astra",
        "oh-my-pi": "openai/gpt-6.3-astra",
        opencode: "openai/gpt-6.3-astra",
        cursor: "auto",
        grok: "grok-4.7",
        antigravity: "gemini-4-neon-high",
        copilot: "auto",
      },
    })
    expect(saved.body.config).not.toHaveProperty("budget")
    // What the patch did not name is kept.
    expect(config.models["claude-code"]?.helpers).toBe("sonnet")
    const file = () => Bun.file(join(repo.home, ".qualitylayer", "config.json")).json()
    expect((await file()).models.codex.helpers).toBe("session")

    // Refusals: a removed setting, a model the agent does not offer (another agent's model
    // included), `session` for a judge or a second opinion, an agent that is neither, a bad budget.
    for (const bad of [
      { role: "product" },
      { steps: { docs: false } },
      { autoAdvance: { framing: true } },
      { subagents: { codex: "session" } },
      { models: { codex: { helpers: "gpt-9" } } },
      { models: { codex: { helpers: "sonnet" } } },
      { models: { codex: { judge: "session" } } },
      { models: { gemini: { helpers: "session" } } },
      { secondOpinion: { models: { codex: "session" } } },
      { secondOpinion: { on: true } },
      { sidebar: { autoOpen: "off" } },
      { notifications: { sound: "off" } },
      { agents: { codex: { enabled: "yes" } } },
      { agents: { gemini: { enabled: false } } },
      { editor: "emacs" },
      { sessions: { idleStop: "1h" } },
      { links: "app" },
      { alwaysCheckpoints: true },
      { budget: { tokens: 5 } },
    ]) {
      const refused = await put(bad)
      expect(refused.status, JSON.stringify(bad)).toBe(400)
    }
    const removed = await put({ steps: { docs: false } })
    expect((removed.body.error as { message: string }).message).toBe("steps is not a setting")
    expect((await file()).models.codex.helpers).toBe("session")

    // Back to the defaults, for the tests after this one.
    await put({
      models: { codex: { helpers: "gpt-6.1-sol" }, "claude-code": { judge: "opus" } },
      secondOpinion: { models: { "claude-code": "sonnet" } },
    })
  })

  test("config round-trips; gate and autostart switches are neither offered nor stored", async () => {
    const before = await data("/api/config")
    expect((before.body.config as Record<string, unknown>).gates).toBeUndefined()
    expect((before.body.config as { cockpit: Record<string, unknown> }).cockpit.autostart).toBe(
      undefined,
    )
    // Retired switches are refused, not quietly stored.
    for (const retired of [{ gates: { research: false } }, { cockpit: { autostart: false } }]) {
      const refused = await data("/api/config", { method: "PUT", body: JSON.stringify(retired) })
      expect(refused.status, JSON.stringify(retired)).toBe(400)
    }
    const after = await data("/api/config", {
      method: "PUT",
      body: JSON.stringify({ theme: "dark" }),
    })
    const config = after.body.config as Record<string, unknown> & { theme: string }
    expect(config.gates).toBeUndefined()
    expect((config.cockpit as Record<string, unknown>).autostart).toBeUndefined()
    // The file on disk drops both keys with that write.
    const stored = JSON.parse(
      await Bun.file(join(repo.home, ".qualitylayer", "config.json")).text(),
    )
    expect(stored.gates).toBeUndefined()
    expect(stored.cockpit.autostart).toBeUndefined()
    // The theme choice is kept in the config, so it outlives a server restart.
    expect(config.theme).toBe("dark")
    expect(((await data("/api/config")).body.config as { theme: string }).theme).toBe("dark")
    // The shell carries it from the first paint, before the page asks for the config.
    expect(await (await call("/", {}, null)).text()).toContain('data-theme="dark"')
    // Invalid new choices are refused without replacing the saved choice.
    const legacy = await data("/api/config", {
      method: "PUT",
      body: JSON.stringify({ theme: "tokyo" }),
    })
    expect(legacy.status).toBe(400)
    expect(((await data("/api/config")).body.config as { theme: string }).theme).toBe("dark")
    // A theme saved by an old version follows the system when it is read.
    await ctx.fs.writeFile(
      join(ctx.home, "config.json"),
      JSON.stringify({ ...stored, theme: "tokyo" }),
    )
    expect(((await data("/api/config")).body.config as { theme: string }).theme).toBe("system")
  })

  test("the cost route answers from this machine's transcripts, labelled as an estimate", async () => {
    const cost = await data(`/api/tasks/${taskId}/cost`)
    expect(cost.status).toBe(200)
    const body = cost.body.cost as {
      steps: unknown[]
      total: { all: number }
      note: string
    }
    // The scripted agent names no raw session id: nothing to read, nothing counted.
    expect(body.steps).toEqual([])
    expect(body.total.all).toBe(0)
    expect(body).not.toHaveProperty("budget")
    expect(body.note).toBe("usage value from agent records and model prices")
    expect((await data("/api/tasks/nope~nothing/cost")).status).toBe(404)
  })

  test("search finds the task by a word in its plan", async () => {
    const found = await data("/api/find?q=version")
    expect((found.body.results as unknown[]).length).toBeGreaterThan(0)
  })

  test("a bad decision is refused; a good one settles the gate once", async () => {
    const bad = await data(`/api/tasks/${taskId}/gate`, {
      method: "POST",
      body: JSON.stringify({ decision: "maybe" }),
    })
    expect(bad.status).toBe(400)
    const good = await data(`/api/tasks/${taskId}/gate`, {
      method: "POST",
      body: JSON.stringify({ decision: "approved" }),
    })
    expect(good.status).toBe(200)
    const again = await data(`/api/tasks/${taskId}/gate`, {
      method: "POST",
      body: JSON.stringify({ decision: "changes" }),
    })
    expect(again.status).toBe(409)
  })

  test("unknown routes and methods", async () => {
    expect((await call("/api/nothing")).status).toBe(404)
    expect((await call("/api/tasks", { method: "PUT" })).status).toBe(405)
  })
})

describe("the event stream", () => {
  test("says hello, then relays what the hub publishes", async () => {
    const abort = new AbortController()
    const response = await handle(
      new Request(`${BASE}/stream`, {
        headers: { host: `127.0.0.1:${PORT}`, "x-qualitylayer-token": TOKEN },
        signal: abort.signal,
      }),
    )
    expect(response.headers.get("content-type")).toBe("text/event-stream")
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    const hello = decoder.decode((await reader.read()).value)
    expect(hello).toBe('data: {"type":"hello"}\n\n')
    expect(hub.size).toBe(1)

    hub.publish({ type: "gate-opened", path: "/x/gate.json" })
    const next = decoder.decode((await reader.read()).value)
    expect(JSON.parse(next.replace(/^data: /, "")).type).toBe("gate-opened")

    await reader.cancel()
    abort.abort()
    expect(hub.size).toBe(0)
  })

  test("the viewers route counts the open pages, behind the token", async () => {
    // A gate opens a page only when no page holds the stream (T81).
    expect((await call("/api/viewers", {}, null)).status).toBe(401)
    expect((await data("/api/viewers")).body.tabs).toBe(0)
    const abort = new AbortController()
    const response = await handle(
      new Request(`${BASE}/stream`, {
        headers: { host: `127.0.0.1:${PORT}`, "x-qualitylayer-token": TOKEN },
        signal: abort.signal,
      }),
    )
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    await reader.read()
    expect((await data("/api/viewers")).body.tabs).toBe(1)
    await reader.cancel()
    abort.abort()
    expect((await data("/api/viewers")).body.tabs).toBe(0)
  })
})

describe("a task in Verify: its quality pass", () => {
  let verifying: TmpRepo
  let verifyingId = ""
  let ask: (path: string) => Promise<Record<string, unknown>>

  beforeAll(async () => {
    verifying = await tmpRepo()
    // The user asked for the security review; its block is recorded, the judge still to come.
    const trace = await runAgent(verifying, "add a --version flag to the cli", {
      build: true,
      overrides: ["+security"],
      stopAt: "quality",
      cards: cardsOfSlices([{}, {}]),
    })
    const log = String(trace.final.json.record_in)
    await Bun.write(
      log,
      appendToSection(
        await Bun.file(log).text(),
        "Security",
        "### Security\n\n**Result:** done · nothing severe in the change\n",
      ),
    )
    const there = realCtx({ env: verifying.env, cwd: verifying.repo })
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const own = signedIn(
      createHandler(admitted(there), { port: PORT, token: TOKEN }, new Hub()),
      TOKEN,
    )
    const request = (path: string) =>
      own(
        new Request(`${BASE}${path}`, {
          headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
        }),
      ).then((response) => response.json() as Promise<Record<string, unknown>>)
    ask = request
    const listed = await request("/api/tasks")
    verifyingId = encodeURIComponent((listed.tasks as { id: string }[])[0]?.id ?? "")
  }, 120_000)

  afterAll(() => {
    verifying?.cleanup()
  })

  test("the quality pass lists the Security review with its state", async () => {
    const task = (await ask(`/api/tasks/${verifyingId}`)).task as {
      stage: string
      quality: { step: string; state: string; result?: string }[]
      flow: { security: boolean }
    }
    expect(task.stage).toBe("verify")
    expect(task.flow.security).toBe(true)
    expect(task.quality.map((row) => row.step)).toEqual(["security"])
    expect(task.quality[0]).toMatchObject({ state: "done" })
    expect(task.quality[0]?.result).toContain("nothing severe")
  })

  test("the task payload carries no route card: the page draws none above its tabs", async () => {
    const task = (await ask(`/api/tasks/${verifyingId}`)).task as Record<string, unknown>
    expect(task.stage).toBe("verify")
    expect("routeCard" in task).toBe(false)
  })
})

describe("pairing: a browser holds a session cookie, never the key", () => {
  const HOST = `127.0.0.1:${PORT}`
  /** A browser following a link: no key, only what it holds. */
  const visit = (path: string, headers: Record<string, string> = {}, via = handle) =>
    via(new Request(`${BASE}${path}`, { headers: { host: HOST, ...headers } }))
  const code = async (remember = false, via = handle): Promise<string> => {
    const made = await via(
      new Request(`${BASE}/api/pair`, {
        method: "POST",
        body: JSON.stringify({ remember }),
        headers: { host: HOST, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
    expect(made.status).toBe(200)
    return String(((await made.json()) as { code: string }).code)
  }
  /** The `ql_key_<server>=…` pair a browser would send back. */
  const cookieOf = (response: Response): string =>
    (response.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
  const withCookie = (cookie: string, headers: Record<string, string> = {}) => ({
    cookie,
    origin: BASE,
    "sec-fetch-site": "same-origin",
    ...headers,
  })

  test("a reusable pairing link sets a session cookie, and the cookie alone opens the API", async () => {
    const link = await code()
    const paired = await visit(`/pair/${link}`)
    expect(paired.status).toBe(302)
    expect(paired.headers.get("location")).toBe("/")
    const attributes = paired.headers.get("set-cookie") ?? ""
    expect(attributes).toMatch(/^ql_key_[0-9a-f]{12}=[A-Za-z0-9_-]{20,};/)
    for (const attribute of ["HttpOnly", "SameSite=Strict", "Path=/"]) {
      expect(attributes).toContain(attribute)
    }
    // A session cookie: the browser forgets it with the window.
    expect(attributes).not.toContain("Max-Age")
    expect(attributes).not.toContain("Expires")
    // The cookie holds a session id; the key never leaves the server and the CLI.
    expect(attributes).not.toContain(TOKEN)

    const cookie = cookieOf(paired)
    expect((await visit("/api/tasks", withCookie(cookie))).status).toBe(200)
    const repeated = await visit(`/pair/${link}`)
    expect(repeated.status).toBe(302)
    expect((await visit("/api/tasks", withCookie(cookieOf(repeated)))).status).toBe(200)
    const unknown = await visit("/pair/not-a-code")
    expect(unknown.status).toBe(302)
    expect(unknown.headers.get("location")).toBe("/?in=browser")
    expect(unknown.headers.get("set-cookie")).toBeNull()
  })

  test("the App's own window stays marked as the App's through the pairing redirect", async () => {
    const link = await code()
    const paired = await visit(`/pair/${link}?in=app`)
    expect(paired.headers.get("location")).toBe("/?in=app")
    // Nothing else a link carries is passed on.
    const other = await visit(`/pair/${await code()}?in=app&next=https://evil.example`)
    expect(other.headers.get("location")).toBe("/?in=app")
  })

  test("local pairing links remain usable after the old expiry and a long absence", async () => {
    let at = Date.now()
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const timed = signedIn(
      createHandler(
        admitted({ ...ctx, clock: { ...ctx.clock, now: () => at } }),
        { port: PORT, token: TOKEN },
        new Hub(),
      ),
      TOKEN,
    )
    const first = await code(false, timed)
    at += 59_000
    expect((await visit(`/pair/${first}`, {}, timed)).status).toBe(302)

    const second = await code(false, timed)
    at += 61_000
    expect((await visit(`/pair/${second}`, {}, timed)).status).toBe(302)
    at += 90 * 24 * 60 * 60_000
    expect((await visit(`/pair/${first}`, {}, timed)).status).toBe(302)
  })

  test("a pairing code is not a key", async () => {
    const link = await code()
    const asKey = await visit("/api/tasks", { origin: BASE, "x-qualitylayer-token": link })
    expect(asKey.status).toBe(401)
  })

  test("Remember this browser keeps the cookie for 30 days; otherwise it ends with the session", async () => {
    const remembered = await visit(`/pair/${await code(true)}`)
    expect(remembered.headers.get("set-cookie")).toContain("Max-Age=2592000")
    const plain = await visit(`/pair/${await code(false)}`)
    expect(plain.headers.get("set-cookie")).not.toContain("Max-Age")
  })

  test("a page address that already carries a key is exchanged for a cookie", async () => {
    const made = await call("/api/session", { method: "POST" })
    expect(made.status).toBe(200)
    const cookie = cookieOf(made)
    expect(cookie).toMatch(/^ql_key_[0-9a-f]{12}=/)
    expect((await visit("/api/tasks", withCookie(cookie))).status).toBe(200)
    // Without the key or a session there is nothing to exchange.
    expect((await call("/api/session", { method: "POST" }, null)).status).toBe(401)
  })

  test("another local page cannot use the cookie: other port, same-site, but a plain client can", async () => {
    const cookie = cookieOf(await visit(`/pair/${await code()}`))
    const otherPort = { cookie, origin: "http://localhost:3000" }
    expect((await visit("/api/tasks", otherPort)).status).toBe(403)
    const sameSite = { cookie, "sec-fetch-site": "same-site" }
    expect((await visit("/api/tasks", sameSite)).status).toBe(403)
    // The same cookie from a client that sends neither header: allowed, as the key header is.
    expect((await visit("/api/tasks", { cookie })).status).toBe(200)
    expect(
      (await visit("/api/tasks", { cookie: "ql_key=forged-forged-forged-forged" })).status,
    ).toBe(401)
  })

  test("the sessions are kept owner-only, as hashes, and survive a restart", async () => {
    const cookie = cookieOf(await visit(`/pair/${await code()}`))
    const file = join(ctx.home, "cockpit.sessions")
    const kept = await Bun.file(file).text()
    expect(kept).not.toContain(cookie.slice(cookie.indexOf("=") + 1))
    if (process.platform !== "win32") expect((await Bun.file(file).stat()).mode & 0o777).toBe(0o600)

    const { createHandler } = await import("../../src/server/serve.ts")
    const { loadSessions } = await import("../../src/server/sessions.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const restarted = signedIn(
      createHandler(
        admitted(ctx),
        { port: PORT, token: TOKEN, sessions: await loadSessions(ctx) },
        new Hub(),
      ),
      TOKEN,
    )
    expect((await visit("/api/tasks", withCookie(cookie), restarted)).status).toBe(200)
  })

  test("two Cockpits on one host name keep their own cookies in one browser", async () => {
    // A browser keys cookies by host name, not port: a second server's pairing must not replace the
    // first one's cookie, or the first server's open pages get 401 on their next call.
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const otherToken = "other-token-other-token-other-token"
    const other = signedIn(
      createHandler(admitted(ctx), { port: PORT, token: otherToken }, new Hub()),
      TOKEN,
    )
    const otherCode = async () => {
      const made = await other(
        new Request(`${BASE}/api/pair`, {
          method: "POST",
          body: "{}",
          headers: { host: HOST, origin: BASE, "x-qualitylayer-token": otherToken },
        }),
      )
      return String(((await made.json()) as { code: string }).code)
    }
    const jar = new Map<string, string>()
    const keep = (response: Response) => {
      const [name, value] = cookieOf(response).split("=")
      jar.set(name as string, value as string)
    }
    const held = () => ({ cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") })

    keep(await visit(`/pair/${await code()}`))
    keep(await visit(`/pair/${await otherCode()}`, {}, other))
    expect(jar.size).toBe(2)
    // Both pages' calls carry both cookies; each server finds its own.
    expect((await visit("/api/tasks", withCookie(held().cookie))).status).toBe(200)
    expect((await visit("/api/tasks", withCookie(held().cookie), other)).status).toBe(200)
    // Neither server takes the other's cookie.
    const [first, second] = [...jar]
    for (const [mine, theirs, via] of [
      [first, second, handle],
      [second, first, other],
    ] as const) {
      const only = `${theirs?.[0]}=${theirs?.[1]}`
      expect((await visit("/api/tasks", withCookie(only), via)).status).toBe(401)
      expect(mine?.[0]).not.toBe(theirs?.[0])
    }
  })

  test("forgetting the browsers ends every cookie and keeps the key", async () => {
    const cookie = cookieOf(await visit(`/pair/${await code()}`))
    expect((await visit("/api/tasks", withCookie(cookie))).status).toBe(200)
    expect((await call("/api/sessions", { method: "DELETE" })).status).toBe(200)
    expect((await visit("/api/tasks", withCookie(cookie))).status).toBe(401)
    expect((await call("/api/tasks")).status).toBe(200)
  })
})
