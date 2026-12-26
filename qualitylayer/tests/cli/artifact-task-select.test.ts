// `artifact open|show|check|list --task <slug>` select that task's drafts like QUALITYLAYER_TASK does,
// without binding the session, and refuse a task this checkout does not have.

import { expect, spyOn, test } from "bun:test"
import { mkdir, readdir } from "node:fs/promises"
import { join } from "node:path"
import { addArtifactComment, readComments } from "../../src/core/gate/comments.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { run } from "../../src/main.ts"
import { admitted } from "../helpers/admission.ts"
import { page, world } from "../helpers/lastingWorld.ts"

type Reply = { code: number; json: Record<string, unknown> }

/** `run` in this process with --json, its envelope read back from stdout. */
async function call(ctx: Ctx, args: string[]): Promise<Reply> {
  let out = ""
  const write = spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    out += String(chunk)
    return true
  })
  try {
    const code = await run([...args, "--json"], admitted(ctx))
    return { code, json: JSON.parse(out) as Record<string, unknown> }
  } finally {
    write.mockRestore()
  }
}

const errorOf = (reply: Reply) => reply.json.error as { code: string; message: string }
const names = (reply: Reply) =>
  (reply.json.task_artifacts as { name: string }[] | undefined)?.map((row) => row.name).sort()

async function setup() {
  const w = await world()
  const repo = await w.repo("select")
  const a = await repo.task("Alpha workflow")
  const b = await repo.task("Bravo workflow")
  for (const [task, own] of [
    [a, "only-a"],
    [b, "only-b"],
  ] as const) {
    await Bun.write(join(task.dir, "artifacts/draft.html"), page(`Draft of ${task.slug}`))
    await Bun.write(join(task.dir, `artifacts/${own}.html`), page(own))
  }
  return { w, repo, a, b }
}

test("show, check and list select the named task's drafts, leave the session unbound, and match the environment variable", async () => {
  const { w, repo, a, b } = await setup()
  try {
    const unbound = repo.ctx
    const sessions = join(w.home, "projects", repo.ref.id, "sessions")
    const before = await readdir(sessions).catch(() => [])

    const listA = await call(unbound, ["artifact", "list", "--task", a.slug])
    expect(listA.json).toMatchObject({ ok: true, task: a.slug })
    expect(names(listA)).toEqual(["draft", "only-a"])
    const listB = await call(unbound, ["artifact", "list", "--task", b.slug])
    expect(listB.json).toMatchObject({ ok: true, task: b.slug })
    expect(names(listB)).toEqual(["draft", "only-b"])
    // Without it the session names no task: only the project's artifacts.
    expect((await call(unbound, ["artifact", "list"])).json.task).toBeUndefined()

    for (const task of [a, b]) {
      const shown = await call(unbound, ["artifact", "show", "draft", "--task", task.slug])
      expect(shown.json).toMatchObject({ ok: true, artifact: "draft" })
      expect(shown.json.path).toBe(join(task.dir, "artifacts/draft.html"))
    }
    expect((await call(unbound, ["artifact", "check", "only-a", "--task", a.slug])).json.ok).toBe(
      true,
    )
    expect((await call(unbound, ["artifact", "check", "only-b", "--task", b.slug])).json.ok).toBe(
      true,
    )
    // Each task sees only its own drafts, and the other task's name is not found.
    for (const [sub, task, other] of [
      ["check", a, "only-b"],
      ["check", b, "only-a"],
      ["show", a, "only-b"],
      ["open", b, "only-a"],
    ] as const) {
      const refused = await call(unbound, ["artifact", sub, other, "--task", task.slug])
      expect(refused.code).toBe(1)
      expect(errorOf(refused)).toMatchObject({ code: "bad_args" })
      expect(errorOf(refused).message).toContain(`no artifact "${other}"`)
    }

    // The environment variable selects exactly the same drafts.
    const env = {
      ...unbound,
      env: {
        ...unbound.env,
        get: (n: string) => (n === "QUALITYLAYER_TASK" ? b.slug : unbound.env.get(n)),
      },
    }
    expect(names(await call(env, ["artifact", "list"]))).toEqual(["draft", "only-b"])
    const viaEnv = await call(env, ["artifact", "show", "draft"])
    expect(viaEnv.json.path).toBe(join(b.dir, "artifacts/draft.html"))
    // An explicit --task wins over the environment, as for every command.
    expect(names(await call(env, ["artifact", "list", "--task", a.slug]))).toEqual([
      "draft",
      "only-a",
    ])

    expect(await readdir(sessions).catch(() => [])).toEqual(before)
  } finally {
    await w.cleanup()
  }
})

test("artifact comments --task lists, adds and resolves that task's comments from an unbound session", async () => {
  const { w, repo, a, b } = await setup()
  try {
    const comment = await addArtifactComment(
      {
        ...repo.ctx,
        env: {
          ...repo.ctx.env,
          get: (n) => (n === "QUALITYLAYER_TASK" ? a.slug : repo.ctx.env.get(n)),
        },
      },
      a,
      "artifacts/draft.html",
      "Tighten the heading",
    )
    const listed = await call(repo.ctx, ["artifact", "comments", "draft", "--task", a.slug])
    expect(listed.json).toMatchObject({ ok: true, artifact: "draft" })
    expect(listed.json.path).toBe(join(a.dir, "artifacts/draft.html"))
    expect((listed.json.comments as { id: string }[]).map((c) => c.id)).toEqual([comment.id])
    // The next commands it names reach the same task.
    expect(listed.json.then_do).toContain(
      `resolve <id> --answer "<one line on what changed>" --task ${a.slug}`,
    )
    // The other task's draft of the same name has no comments.
    const other = await call(repo.ctx, ["artifact", "comments", "draft", "--task", b.slug])
    expect(other.json.path).toBe(join(b.dir, "artifacts/draft.html"))
    expect(other.json.comments).toEqual([])
    const resolved = await call(repo.ctx, [
      "artifact",
      "comments",
      "draft",
      "resolve",
      comment.id,
      "--answer",
      "Shorter heading",
      "--task",
      a.slug,
    ])
    expect(resolved.json).toMatchObject({ ok: true, resolved: [comment.id] })
    const pending = await addArtifactComment(repo.ctx, a, "artifacts/draft.html", "Change tax")
    const bulk = ["artifact", "comments", "draft", "resolve", "all", "--task", a.slug]
    expect((await call(repo.ctx, bulk)).json.resolved).toEqual([])
    const read = ["artifact", "comments", "draft", "--task", a.slug]
    expect((await call(repo.ctx, read)).json.comments).toMatchObject([
      { answer: "Shorter heading" },
      { id: pending.id, new: true },
    ])
    expect((await call(repo.ctx, [...bulk, "--answer", "Tax fixed"])).json.resolved).toEqual([
      pending.id,
    ])
    const answered = await call(repo.ctx, read)
    expect(answered.json.comments).toMatchObject([
      { answer: "Shorter heading" },
      { answer: "Tax fixed" },
    ])
    expect(answered.json.then_do).toBeUndefined()
    const refused = await call(repo.ctx, [
      "artifact",
      "comments",
      "draft",
      "--task",
      a.slug,
      "--project",
    ])
    expect(refused.code).toBe(1)
    expect(errorOf(refused).message).toContain("--task")
    const unknown = await call(repo.ctx, ["artifact", "comments", "draft", "--task", "no-such"])
    expect(errorOf(unknown)).toEqual({
      code: "no_task",
      message: 'no task "no-such" in this repository',
    })
  } finally {
    await w.cleanup()
  }
})

test("artifact export keeps the page's scripts and warns of nothing", async () => {
  const { w, repo, a } = await setup()
  try {
    const scripted =
      '<!doctype html><title>Workspace</title><body><div id="root"></div><script>document.getElementById("root").textContent="Exports"</script></body>'
    await Bun.write(join(a.dir, "artifacts/scripted.html"), scripted)
    const out = join(w.root, "scripted-export.html")
    const exported = await call(repo.ctx, [
      "artifact",
      "export",
      "scripted",
      "--out",
      out,
      "--task",
      a.slug,
    ])
    expect(exported.json).toMatchObject({ ok: true, path: out })
    expect(exported.json.warning).toBeUndefined()
    expect(await Bun.file(out).text()).toBe(scripted)
  } finally {
    await w.cleanup()
  }
})

test("--task refuses an unknown task and a task of another repository, for every selecting subcommand", async () => {
  const { w, repo, a } = await setup()
  try {
    const other = await w.repo("elsewhere")
    const foreign = await other.task("Charlie workflow")
    await Bun.write(join(foreign.dir, "artifacts/draft.html"), page("Foreign"))
    for (const slug of ["no-such-task", foreign.slug]) {
      for (const args of [
        ["list"],
        ["show", "draft"],
        ["check", "draft"],
        ["open", "draft", "--no-open"],
      ]) {
        const refused = await call(repo.ctx, ["artifact", ...args, "--task", slug])
        expect(refused.code, `${args[0]} ${slug}`).toBe(1)
        expect(errorOf(refused)).toEqual({
          code: "no_task",
          message: `no task "${slug}" in this repository`,
        })
      }
    }
    // The foreign task is still found from its own checkout.
    expect(names(await call(other.ctx, ["artifact", "list", "--task", foreign.slug]))).toEqual([
      "draft",
    ])
    // The named task of this checkout is unaffected.
    expect((await call(repo.ctx, ["artifact", "check", "draft", "--task", a.slug])).json.ok).toBe(
      true,
    )
  } finally {
    await w.cleanup()
  }
})

test("--task with --project is refused; --project alone and --task alone still work", async () => {
  const { w, repo, a } = await setup()
  try {
    for (const args of [
      ["list"],
      ["show", "draft"],
      ["check", "draft"],
      ["open", "draft", "--no-open"],
    ]) {
      const refused = await call(repo.ctx, ["artifact", ...args, "--task", a.slug, "--project"])
      expect(refused.code, args[0]).toBe(1)
      expect(errorOf(refused)).toMatchObject({ code: "bad_args" })
      expect(errorOf(refused).message).toContain("--task")
      expect(errorOf(refused).message).toContain("--project")
    }
    const project = await call(repo.ctx, ["artifact", "list", "--project"])
    expect(project.json.ok).toBe(true)
    expect(project.json.task).toBeUndefined()
  } finally {
    await w.cleanup()
  }
})

test("--task selects an archived task by name, as the environment variable does", async () => {
  const { w, repo, a } = await setup()
  try {
    await setArchived(repo.ctx, a, true)
    const listed = await call(repo.ctx, ["artifact", "list", "--task", a.slug])
    expect(listed.json).toMatchObject({ ok: true, task: a.slug })
    expect(names(listed)).toEqual(["draft", "only-a"])
  } finally {
    await w.cleanup()
  }
})

for (const state of ["archived", "shipped", "abandoned"] as const) {
  test.each(["new", "add", "resolve"] as const)(
    `closed task ${state} refuses artifact %s while project authoring and reads stay available`,
    async (action) => {
      const { w, repo, a } = await setup()
      try {
        const session = "closed-artifact-fixture"
        const words = "Please keep this feedback on the existing artifact"
        await mkdir(join(w.root, "home", ".claude", "projects", "fixture"), { recursive: true })
        await Bun.write(
          join(w.root, "home", ".claude", "projects", "fixture", `${session}.jsonl`),
          `${JSON.stringify({ type: "user", sessionId: session, timestamp: "2026-10-19T07:00:01Z", message: { role: "user", content: words } })}\n`,
        )
        const ctx: Ctx = {
          ...repo.ctx,
          env: {
            ...repo.ctx.env,
            get: (key) =>
              key === "QUALITYLAYER_TASK"
                ? a.slug
                : key === "QUALITYLAYER_AGENT"
                  ? "claude-code"
                  : key === "CLAUDE_CODE_SESSION_ID"
                    ? session
                    : repo.ctx.env.get(key),
          },
        }
        const existing = await addArtifactComment(
          ctx,
          a,
          "artifacts/draft.html",
          "Keep this original note",
        )
        const open = await call(ctx, ["artifact", "comments", "add", "draft", "--asked", words])
        expect(open.code).toBe(0)
        if (state === "archived") await setArchived(ctx, a, true)
        else await patchReadme(ctx, a, { stage: state })
        const before = await readComments(ctx, a)
        const files = await readdir(join(a.dir, "artifacts"))
        const args =
          action === "new"
            ? ["artifact", "new", "blocked-draft"]
            : action === "add"
              ? ["artifact", "comments", "add", "draft", "--asked", words]
              : ["artifact", "comments", "draft", "resolve", existing.id, "--answer", "Changed"]
        const refused = await call(ctx, args)
        expect(refused.code).toBe(1)
        expect(errorOf(refused).message).toMatch(/closed|read-only/)
        expect(await readdir(join(a.dir, "artifacts"))).toEqual(files)
        expect(await readComments(ctx, a)).toEqual(before)
        expect((await call(ctx, ["artifact", "list"])).json.ok).toBe(true)
        expect((await call(ctx, ["artifact", "comments", "draft"])).json.ok).toBe(true)
        const project = await call(ctx, ["artifact", "new", "project-ok", "--project"])
        expect(project.json).toMatchObject({ ok: true, scope: "project" })
        // Standalone artifact feedback is retired: the project artifact takes no comment.
        const retired = await call(ctx, [
          "artifact",
          "comments",
          "add",
          "project-ok",
          "--project",
          "--asked",
          words,
        ])
        expect(retired.code).toBe(1)
        expect(errorOf(retired).message).toContain("retired")
      } finally {
        await w.cleanup()
      }
    },
  )
}
