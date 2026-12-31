// A task from its build to `shipped`, from any checkout of the repository, through the built binary. No
// test pushes or calls `gh` for real.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { realpathSync, rmSync } from "node:fs"
import { chmod, rm } from "node:fs/promises"
import { join } from "node:path"
import { keyOf } from "../../src/core/task/binding.ts"
import { readme, runtimeDir } from "../helpers/buildSuite.ts"
import { approveInCockpit, startCockpit } from "../helpers/cockpit.ts"
import { type AgentTrace, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { ladder, type Rung } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
afterEach(() => repo?.cleanup())

// One scripted walk for the file: each test starts from a copy of one of its stops, so the
// rungs below it are walked once however many tests need them.
const walk = ladder({ rungs: ["final", "shipped"] })

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function prepared(rung: Rung): Promise<AgentTrace> {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

describe("build: Implement to shipped", () => {
  test("a crash before clearing the settled closing marker still returns the ship handoff", async () => {
    const trace = await prepared("shipped")
    const stateFile = join(await runtimeDir(repo, trace.taskSlug), "ship.json")
    const state = JSON.parse(await Bun.file(stateFile).text()) as Record<string, unknown>
    await Bun.write(stateFile, `${JSON.stringify({ ...state, announced: false })}\n`)
    await Bun.write(join(stateFile, "..", "closing-pending"), "interrupted\n")
    const resumed = await repo.run(["ship"])
    expect(resumed.json.phase).toBe("ship")
    expect(String(resumed.json.description)).toContain("## Why")
    expect(await Bun.file(join(stateFile, "..", "closing-pending")).exists()).toBe(false)
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("shipped")
    // The next case must restore source, environment and its own copy of the trace.
    await Bun.write(join(repo.repo, "README.md"), "# BUILD-SEED-ISOLATION-MUTATION\n")
    repo.env.CLAUDE_CODE_SESSION_ID = "build-seed-isolation-mutation"
    trace.phases.push("plan")
    trace.final.json.phase = "build-seed-isolation-mutation"
  })

  test("a recorded delivery choice settles while an unrecorded ship handoff repeats briefly", async () => {
    const trace = await prepared("shipped")
    expect(trace.final.json.done).toBe(true)
    const runtime = await runtimeDir(repo, trace.taskSlug)
    const stateFile = join(runtime, "ship.json")
    const choiceFile = join(runtime, "ship-choice.json")
    const state = JSON.parse(await Bun.file(stateFile).text()) as Record<string, unknown>
    await Bun.write(
      stateFile,
      `${JSON.stringify({ ...state, announced: true, announcedAt: Date.now() })}\n`,
    )
    await Bun.write(choiceFile, `${JSON.stringify({ choice: "only", at: Date.now() })}\n`)
    const closingHead = await repo.git(["rev-parse", "HEAD"])

    // The person's recorded Approve only choice needs no second delivery handoff or pull request.
    const settled = await repo.run(["ship", "--task", trace.taskSlug])
    expect(settled.json.phase).not.toBe("ship")
    expect(settled.json.done).toBe(true)
    expect(settled.json.pull_request).toBeUndefined()
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("shipped")
    expect((await Bun.file(choiceFile).json()).choice).toBe("only")
    expect(await repo.git(["rev-parse", "HEAD"])).toBe(closingHead)

    // A missing choice models an interrupted delivery, not permission to push or open a PR.
    await rm(choiceFile)
    const again = await repo.run(["ship", "--task", trace.taskSlug])
    expect(again.json.phase).toBe("ship")
    expect(String(again.json.description)).toContain("## Why")
    expect(typeof again.json.instructions).toBe("string")
    expect(again.json.pull_request).toBeUndefined()
    expect(await Bun.file(choiceFile).exists()).toBe(false)

    // The replay window is bounded even if no delivery choice ever arrives.
    await Bun.write(
      stateFile,
      `${JSON.stringify({ ...state, announced: true, announcedAt: Date.now() - 16 * 60_000 })}\n`,
    )
    const expired = await repo.run(["ship", "--task", trace.taskSlug])
    expect(expired.json.phase).not.toBe("ship")
    expect(expired.json.done).toBe(true)
    expect(expired.json.pull_request).toBeUndefined()
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("shipped")
    expect(await repo.git(["rev-parse", "HEAD"])).toBe(closingHead)
  })

  test("final approval never runs a closing commit or the repository's pre-commit hook", async () => {
    const trace = await prepared("final")
    const hook = join(repo.repo, ".git", "hooks", "pre-commit")
    repo.onCleanup(() => rmSync(hook, { force: true }))
    const attempted = join(repo.repo, ".git", "closing-commit-attempt")
    await Bun.write(
      hook,
      "#!/bin/sh\nprintf 'attempted\\n' > .git/closing-commit-attempt\nexit 1\n",
    )
    await chmod(hook, 0o755)
    const head = await repo.git(["rev-parse", "HEAD"])
    const staged = await repo.git(["diff", "--cached", "--name-status"])
    const approved = await approveInCockpit(repo)
    expect(approved.status).toBe(200)
    expect(approved.json.ok).toBe(true)
    expect(await Bun.file(attempted).exists()).toBe(false)
    // The approved task is closed to a bare command: the ship verb names it.
    const resumed = await repo.run(["ship", "--task", trace.taskSlug])
    expect(resumed.json.phase).toBe("ship")
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("shipped")
    expect(await repo.git(["rev-parse", "HEAD"])).toBe(head)
    expect(await repo.git(["diff", "--cached", "--name-status"])).toBe(staged)
    expect(await Bun.file(attempted).exists()).toBe(false)
    expect(String(resumed.json.description)).toContain("## Why")
    expect(await Bun.file(String(resumed.json.description_file)).text()).toBe(
      String(resumed.json.description),
    )
  })

  test("a build moves to the worktree that holds its code, and only there it is finished", async () => {
    const { taskSlug: slug } = await prepared("final")
    repo.env.CLAUDE_CODE_SESSION_ID = "moves-the-build"
    const root = realpathSync(repo.root)
    const [main, worktree] = [realpathSync(repo.repo), join(root, "wt-pr")]
    const commit = async (cwd: string, file: string) => {
      await Bun.write(join(cwd, file), `export const from = "${file}"\n`)
      await repo.git(["add", file], cwd)
      await repo.git(["commit", "--quiet", "-m", file], cwd)
    }
    // It is stacked on another pull request, whose commit is never this task's.
    await repo.git(["switch", "--quiet", "-c", "pull-request-below"])
    await commit(main, "below.ts")
    const fork = await repo.git(["rev-parse", "HEAD"])
    await repo.git(["switch", "--quiet", "main"])
    const branch = ["-b", "open-pull-request", worktree, "pull-request-below"]
    await repo.git(["worktree", "add", "--quiet", ...branch])
    await commit(worktree, "pull-request.ts")
    await commit(main, "merged.ts")
    // Files of another pull request, staged there to build on: nothing calls them this task's.
    await Bun.write(join(worktree, "other-request.ts"), "export const other = 1\n")
    await repo.git(["add", "other-request.ts"], worktree)

    const moved = await repo.run(["task", "takeover", slug], { cwd: worktree })
    expect(moved.json, moved.stdout).toMatchObject({ ok: true, task: slug, phase: "task" })
    const plan = (at: string) => Bun.file(join(taskFolder(at, slug), "01-plan.md"))
    expect(await plan(main).exists()).toBe(false)
    expect(await readme(worktree, slug)).toMatchObject({
      stage: "verify",
      branch: "open-pull-request",
      base: fork,
      base_ref: "pull-request-below",
    })
    // The main checkout says where the task lives; another open task there never takes its place.
    const stranger = { CLAUDE_CODE_SESSION_ID: "somebody-else" }
    await repo.run(["task", "start", "Another open task"], { cwd: main, env: stranger })
    const refused = await repo.run(["done"], { cwd: main })
    expect(refused.json).toMatchObject({ ok: false, error: { code: "wrong_checkout" } })
    expect(JSON.stringify(refused.json)).toContain(worktree)

    // What passed on the old code is proven again here, and the review opens on this change alone.
    for (const point of ["1", "2"]) {
      const shown = ["evidence", "add", "--point", point, "--", "test", "-f", "pull-request.ts"]
      expect((await repo.run(shown, { cwd: worktree })).json).toMatchObject({ passed: true })
    }
    const checks = join(worktree, "tests", "version.test.ts")
    await Bun.write(checks, 'import { test } from "bun:test"\ntest("built", () => {})\n')
    const finished = await repo.run(["done"], { cwd: worktree })
    expect(finished.json, finished.stdout).toMatchObject({ kind: "ready" })
    // Another session decides nothing while this one may still run, and goes on once its agent has ended.
    const decide = async () =>
      (
        await repo.run(["gate", "decide", "approve", "--task", slug, "--asked", "yes"], {
          cwd: worktree,
          env: stranger,
        })
      ).json as { error: { code: string; message: string } }
    expect((await decide()).error.message).toContain("build runs in")
    const lead = join(await runtimeDir(repo, slug), "live", keyOf("moves-the-build"))
    await Bun.write(join(lead, "process.json"), JSON.stringify({ pid: 2 ** 22 + 1 }))
    expect((await decide()).error.message).not.toContain("build runs in")
    const app = await startCockpit(repo)
    repo.onCleanup(() => app.killSync())
    const listed = (await app.json("/api/tasks")).tasks as { id: string; slug: string }[]
    const id = encodeURIComponent(listed.find((task) => task.slug === slug)?.id ?? "")
    const shown = (await app.json(`/api/tasks/${id}/changes`)) as {
      changes: { files: { path: string }[] }
    }
    const paths = shown.changes.files.map(({ path }) => path)
    expect(paths).toEqual(["pull-request.ts", "tests/version.test.ts"])
  })

  test("a linked worktree takes the task a session names or already had, never another one", async () => {
    repo = await tmpRepo()
    const clean = await repo.git(["rev-parse", "HEAD"])
    const firstSession = { CLAUDE_CODE_SESSION_ID: "worktree-foreign-planner" }
    const secondSession = { CODEX_THREAD_ID: "worktree-requested-planner" }
    const foreign = await runAgent(repo, "Zebra synthetic flag", { env: firstSession })
    const requested = await runAgent(repo, "Alpha synthetic flag", { env: secondSession })
    const tree = async (name: string) => {
      const path = join(repo.root, name)
      await repo.git(["worktree", "add", "--quiet", "-b", name, path, clean])
      const has = (slug: string) => Bun.file(join(taskFolder(path, slug), "01-plan.md")).exists()
      return { path, has }
    }
    const selected = await tree("selected-build")
    const unbound = await repo.run(["done"], { cwd: selected.path })
    expect(unbound.json.ok).toBe(false)
    expect(await selected.has(foreign.taskSlug)).toBe(false)
    expect(await selected.has(requested.taskSlug)).toBe(false)

    const named = ["task", "takeover", requested.taskSlug]
    const taken = await repo.run(named, { cwd: selected.path, env: secondSession })
    expect(taken.json).toMatchObject({ ok: true, task: requested.taskSlug })
    expect(await selected.has(requested.taskSlug)).toBe(true)
    expect(await selected.has(foreign.taskSlug)).toBe(false)
    expect(await repo.git(["branch", "--show-current"], selected.path)).toBe("selected-build")
    expect(await repo.git(["branch", "--show-current"])).toBe("main")

    // Only other people's commits came in here: `done` says so, and another checkout names the way over.
    const hooks = join(await runtimeDir(repo, requested.taskSlug), "tool-hooks.json")
    await Bun.write(hooks, JSON.stringify({ planner: { pre: true, post: true } }))
    await Bun.write(join(selected.path, "merged.ts"), "export const merged = 1\n")
    await repo.git(["add", "merged.ts"], selected.path)
    await repo.git(["commit", "--quiet", "-m", "merged by somebody else"], selected.path)
    const theirs = await repo.run(["done"], { cwd: selected.path, env: secondSession })
    expect(String(theirs.json.say)).toContain("did not make (merged.ts)")
    const away = await repo.run(["next"], { env: secondSession })
    expect(JSON.stringify(away.json)).toContain(`task takeover ${requested.taskSlug}`)

    // The session that planned the other one builds in a worktree of its own: `done` takes it there.
    const bound = await tree("bound-build")
    const own = await repo.run(["done"], { cwd: bound.path, env: firstSession })
    expect(own.json).toMatchObject({ ok: true, task: foreign.taskSlug })
    expect(await bound.has(foreign.taskSlug)).toBe(true)
    expect(await bound.has(requested.taskSlug)).toBe(false)

    // Its change is there now: another worktree gets the task only once it holds the change too.
    await Bun.write(join(bound.path, "zebra.ts"), "export const zebra = 1\n")
    const empty = await tree("empty-build")
    const elsewhere = async () =>
      (await repo.run(["done"], { cwd: empty.path, env: firstSession })).json
    const refused = await elsewhere()
    expect(refused).toMatchObject({ ok: false, error: { code: "wrong_checkout" } })
    for (const word of [bound.path, "zebra.ts", "task takeover"])
      expect(JSON.stringify(refused)).toContain(word)
    expect(await empty.has(foreign.taskSlug)).toBe(false)

    // Another session finishes nothing while the one that builds may still run; one that ended passes it on.
    const other = {
      CLAUDE_CODE_SESSION_ID: "worktree-somebody-else",
      QUALITYLAYER_TASK: foreign.taskSlug,
    }
    const byOther = async () => (await repo.run(["done"], { cwd: bound.path, env: other })).json
    const held = await byOther()
    expect(held).toMatchObject({ ok: false, error: { code: "not_owner" } })
    expect(JSON.stringify(held)).toContain(`task takeover --task ${foreign.taskSlug}`)
    const lead = join(
      await runtimeDir(repo, foreign.taskSlug),
      "live",
      keyOf("worktree-foreign-planner"),
    )
    await Bun.write(join(lead, "process.json"), JSON.stringify({ pid: 2 ** 22 + 1 }))
    expect(await byOther()).toMatchObject({ ok: true, task: foreign.taskSlug })

    // Both worked on the same file: it goes along, and says what stays behind.
    await Bun.write(join(empty.path, "zebra.ts"), "export const zebra = 2\n")
    const along = await repo.run(["done"], { cwd: empty.path, env: other })
    expect(along.json).toMatchObject({ ok: true, task: foreign.taskSlug })
    expect(String(along.json.say)).toContain(`stays in ${realpathSync(bound.path)}: zebra.ts`)
    expect(await empty.has(foreign.taskSlug)).toBe(true)
  })

  test("a plan the repository ignores is copied into the worktree the build starts in", async () => {
    repo = await tmpRepo()
    await Bun.write(join(repo.repo, ".gitignore"), "/docs/*\n/wt-build/\n")
    await repo.git(["add", ".gitignore"])
    await repo.git(["commit", "--quiet", "-m", "ignore docs"])
    const planned = await runAgent(repo, "add a --version flag")
    const worktree = join(repo.root, "wt-build")
    await repo.git(["worktree", "add", "--quiet", "-b", "build-here", worktree, "HEAD"])
    const taken = await repo.run(["task", "takeover", planned.taskSlug], { cwd: worktree })
    expect(taken.json.phase).toBe("task")
    const plan = join(taskFolder(worktree, planned.taskSlug), "01-plan.md")
    expect(await Bun.file(plan).exists()).toBe(true)
  })
})
