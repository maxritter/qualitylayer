import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { agentFileOf } from "../../src/core/docs/names.ts"
import { compass, taskStart } from "../../src/core/next.ts"
import { projectRuntimeDir, resolveRepo } from "../../src/core/paths.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { startTask } from "../../src/core/task/startup.ts"
import { listTasks, loadTask, readmePath } from "../../src/core/task/store.ts"
import { claimTaskReservation } from "../../src/core/task/store-reservation.ts"
import { memCtx } from "../helpers/memCtx.ts"

describe("a QL request starts with a real Plan task", () => {
  test("an exact startup retry preserves its answer mode after defaults change", async () => {
    const { ctx } = memCtx({ env: { CODEX_THREAD_ID: "answers-retry" } })
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error("missing repo")
    const first = await startTask(ctx, repo.data, "Export reports", { answers: "terminal" })
    expect(first.ok).toBe(true)
    await writeConfig(ctx, { answers: "app" })
    const retry = await startTask(ctx, repo.data, "Export reports")
    expect(retry.ok && retry.data.task.answers).toBe("terminal")
    expect(first.ok && retry.ok && retry.data.task.slug).toBe(first.ok && first.data.task.slug)
  })
  test("the initial request displays literal Markdown and QL markers without creating managed sections", async () => {
    const mem = memCtx({
      env: { CODEX_THREAD_ID: "literal-request" },
    })
    const words =
      "Show the literal <!-- ql:done-means --> marker\n## Done means\n```example``` and $&"
    const result = await taskStart(mem.ctx, words, { title: "Literal marker display" })
    expect(result.ok).toBe(true)
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok || !result.ok) throw new Error("missing task")
    const task = await loadTask(mem.ctx, repo.data, String(result.data.task))
    if (!task) throw new Error("missing task")
    const doc = parseDoc(await mem.ctx.fs.readFile(readmePath(task)))
    expect(doc.frontmatter?.request).toBe(words)
    // The request is shown in the agents' Plan file, under Your request.
    const agents = await mem.ctx.fs.readFile(join(task.dir, agentFileOf("plan")))
    expect(agents).toContain("&lt;!-- ql:done-means --&gt;")
    expect(agents).not.toContain("<!-- ql:done-means -->")
    expect(agents).toContain("$&")
  })
  test("a quoted ticket in the request stays a quote inside Your request, not an escaped mark", async () => {
    const mem = memCtx({ env: { CODEX_THREAD_ID: "quoted-ticket" } })
    const words =
      "Add a flag\n\n> The CLI only counts words.\n>\n> - Without the flag, nothing changes.\nUse a > b."
    const result = await taskStart(mem.ctx, words, { title: "Quoted ticket" })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok || !result.ok) throw new Error("missing task")
    const task = await loadTask(mem.ctx, repo.data, String(result.data.task))
    if (!task) throw new Error("missing task")
    const agents = await mem.ctx.fs.readFile(join(task.dir, agentFileOf("plan")))
    expect(agents).toContain("> > The CLI only counts words.")
    expect(agents).toContain("> >\n")
    expect(agents).toContain("> > - Without the flag, nothing changes.")
    expect(agents).not.toContain("&gt; The CLI")
    // A > inside a line is still shown as typed.
    expect(agents).toContain("> Use a &gt; b.")
  })
  for (const identity of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"]) {
    test(`${identity} creates, registers and binds before any question`, async () => {
      const mem = memCtx({ env: { [identity]: "startup-owner" } })
      const words = "Add CSV export for the activity report"
      const first = await taskStart(mem.ctx, words, { title: "Activity report export" })
      expect(first.ok).toBe(true)
      if (!first.ok) return
      expect(first.data).toMatchObject({ phase: "plan", created: true })
      expect(first.data.intake).toBeUndefined()
      const repo = await resolveRepo(mem.ctx)
      if (!repo.ok) throw new Error("missing repo")
      const task = await loadTask(mem.ctx, repo.data, String(first.data.task))
      if (!task) throw new Error("no task created")
      const doc = await mem.ctx.fs.readFile(readmePath(task))
      expect(parseDoc(doc).frontmatter).toMatchObject({
        title: "Activity report export",
        request: words,
        stage: "plan",
        type: "feature",
      })
      expect(await mem.ctx.fs.readFile(join(task.dir, agentFileOf("plan")))).toContain(`> ${words}`)
      expect(
        JSON.parse(
          await mem.ctx.fs.readFile(
            `${mem.ctx.home}/projects/${repo.data.id}/sessions/${keyOf("startup-owner")}.json`,
          ),
        ).slug,
      ).toBe(task.slug)
      expect(await mem.ctx.fs.exists(`${mem.ctx.home}/projects/${repo.data.id}/project.json`)).toBe(
        true,
      )
      expect(await listTasks(mem.ctx, repo.data)).toHaveLength(1)
      expect((await taskStart(mem.ctx, words, { title: "Activity report export" })).ok).toBe(true)
      expect((await compass(mem.ctx)).ok).toBe(true)
      expect(await listTasks(mem.ctx, repo.data)).toHaveLength(1)
    })
  }
  test("an explicit start retry preserves bug type and its original request", async () => {
    const mem = memCtx({ env: { CODEX_THREAD_ID: "bug-start" } })
    const words = "The export crashes with an empty report"
    const first = await taskStart(mem.ctx, words, { type: "bugfix", title: "Empty report crash" })
    const retry = await taskStart(mem.ctx, words, { type: "bugfix", title: "Empty report crash" })
    expect(first.ok && retry.ok && first.data.task).toBe(retry.ok && retry.data.task)
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("missing repo")
    const tasks = await listTasks(mem.ctx, repo.data)
    expect(tasks).toHaveLength(1)
    expect(tasks[0]?.type).toBe("bugfix")
  })
  test("a crash after the Plan is written reuses its reserved task", async () => {
    const mem = memCtx({ env: { CODEX_THREAD_ID: "crash-start" } })
    const write = mem.ctx.fs.atomicWrite
    let fail = true
    mem.ctx.fs.atomicWrite = async (path, text) => {
      if (fail && path.endsWith(`/sessions/${keyOf("crash-start")}.json`)) {
        fail = false
        throw new Error("injected binding failure")
      }
      return write(path, text)
    }
    expect(
      (await taskStart(mem.ctx, "Export report", { title: "Activity report export" })).ok,
    ).toBe(false)
    expect(fail).toBe(false)
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("missing repo")
    const reserved = await listTasks(mem.ctx, repo.data)
    expect(reserved).toHaveLength(1)

    const retried = await taskStart(mem.ctx, "Export report", { title: "Activity report export" })
    expect(retried).toMatchObject({ ok: true, data: { task: reserved[0]?.slug } })
    expect(await listTasks(mem.ctx, repo.data)).toHaveLength(1)
  })
  test("a crash while reserving the empty runtime folder recovers without unowned writes", async () => {
    const mem = memCtx({ env: { CODEX_THREAD_ID: "reserve-crash" } })
    const write = mem.ctx.fs.atomicWrite
    let fail = true
    mem.ctx.fs.atomicWrite = async (path, text) => {
      if (fail && path.endsWith("/startup-owner.json")) {
        fail = false
        throw new Error("injected reservation failure")
      }
      return write(path, text)
    }
    expect(
      (await taskStart(mem.ctx, "Export report", { title: "Activity report export" })).ok,
    ).toBe(false)
    expect(
      (await taskStart(mem.ctx, "Export report", { title: "Activity report export" })).ok,
    ).toBe(true)
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("missing repo")
    expect(await listTasks(mem.ctx, repo.data)).toHaveLength(1)
  })
  test("a start by script leaves the calling session unbound, journals nothing and repeats as a new task", async () => {
    // A machine with no screen (here: reached over SSH) would pick the terminal for itself; a
    // script's task has no session there to answer, so it asks in the App.
    const mem = memCtx({
      env: {
        CODEX_THREAD_ID: "script-session",
        QUALITYLAYER_NO_COCKPIT: "1",
        SSH_CONNECTION: "10.0.0.1 50000 10.0.0.2 22",
      },
    })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("missing repo")
    const first = await startTask(mem.ctx, repo.data, "Export report", { script: true })
    const second = await startTask(mem.ctx, repo.data, "Export report", { script: true })
    if (!first.ok || !second.ok) throw new Error("the script starts failed")
    expect(first.data).toMatchObject({ created: true })
    expect(second.data.task.slug).not.toBe(first.data.task.slug)
    // Inside an agent, a plain start would have chosen the terminal and asked where to answer.
    expect(first.data.task.answers).toBe("app")
    const project = projectRuntimeDir(mem.ctx, repo.data.id)
    expect(await mem.ctx.fs.exists(`${project}/sessions`)).toBe(false)
    expect(await mem.ctx.fs.exists(`${first.data.task.runtimeDir}/session.json`)).toBe(false)
    expect(await mem.ctx.fs.exists(`${first.data.task.runtimeDir}/question.json`)).toBe(false)
  })
  test("a half-started task is not taken for another request of the same session", async () => {
    const { ctx } = memCtx({ env: { CODEX_THREAD_ID: "reserved-session" } })
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error("missing repo")
    const reserved = { slug: "2026-12-26-export-report", owner: keyOf("reserved-session") }
    const claim = (request: string) => claimTaskReservation(ctx, repo.data, reserved, request)
    expect(await claim("Export report")).toBeNull()
    await expect(claim("Import report")).rejects.toThrow("belongs to another request")
    expect(await claim("Export report")).toBeNull()
  })
  test("a corrupted startup filename cannot overwrite a file outside its task", async () => {
    const mem = memCtx({ env: { CODEX_THREAD_ID: "filename-owner" } })
    const words = "Export report"
    expect((await taskStart(mem.ctx, words, { title: "Activity report export" })).ok).toBe(true)
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("missing repo")
    const path = `${projectRuntimeDir(mem.ctx, repo.data.id)}/sessions/${keyOf("filename-owner")}.startup.json`
    const record = JSON.parse(await mem.ctx.fs.readFile(path))
    await mem.ctx.fs.writeFile("/keep.txt", "keep")
    await mem.ctx.fs.writeFile(path, JSON.stringify({ ...record, slug: "../../keep.txt" }))
    expect((await taskStart(mem.ctx, words)).ok).toBe(false)
    expect(await mem.ctx.fs.readFile("/keep.txt")).toBe("keep")
    expect(await listTasks(mem.ctx, repo.data)).toHaveLength(1)
  })
})
