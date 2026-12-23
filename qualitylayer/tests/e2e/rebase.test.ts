// A build may be rebased onto a newer main line, or have it merged in, at any time before the final approval:
// QualityLayer reads the registered build commits from git. Rewriting history requires recording
// the rewritten slice commit; an old commit outside HEAD's history is browsable but not a current
// review patch. The build's commit list, revision and pull request then hold its own commits, excluding work that
// landed on main meanwhile. The built binary runs against a temp repository and temp HOME.

import { beforeAll, test as bunTest, describe, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { join } from "node:path"
import { buildRevision } from "../../src/core/gate/revision.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { TaskReviewHistoryError, taskCommitDiff } from "../../src/core/git/task-diff.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readmePath, resolveTask, type Task } from "../../src/core/task/store.ts"
import { buildCommits } from "../../src/core/timeline.ts"
import { realCtx } from "../../src/ctx.ts"
import { listProjects, taskChanges } from "../../src/server/api.ts"
import { parseCards } from "../helpers/cardFiles.ts"
import { runAgent, SCRIPTED_CARDS, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// Every test has a repository and home of its own, so the tests share nothing and run side by
// side. `repo` is the repository of the test that is running.
const running = new AsyncLocalStorage<TmpRepo>()
const repo = new Proxy({} as TmpRepo, {
  get: (_, key) => Reflect.get(running.getStore() as TmpRepo, key),
})
const test = (name: string, body: () => Promise<unknown>, timeout?: number) =>
  bunTest.concurrent(
    name,
    async () => {
      const own = await tmpRepo()
      try {
        await running.run(own, body)
      } finally {
        own.cleanup()
      }
    },
    timeout,
  )

const commit = async (path: string, text: string, message: string) => {
  await Bun.write(join(repo.repo, path), text)
  await repo.git(["add", path])
  await repo.git(["commit", "--quiet", "-m", message])
}

/**
 * A build on a feature branch: the Plan approved, one commit of the build's own, then someone
 * else's commit on main, brought into the build by `how`.
 */
async function buildWithMovedMain(how: "rebase" | "merge"): Promise<{ slug: string }> {
  await repo.git(["checkout", "--quiet", "-b", "feature"])
  const trace = await runAgent(repo, "add a --version flag", {
    build: true,
    stopAt: "implement",
    cards: SCRIPTED_CARDS.replaceAll("src/main.ts", "src/built.ts"),
  })
  await commit("src/built.ts", "export const built = 1\n", "build: the flag")
  const owned = await taskOf(trace.taskSlug)
  const recorded = await repo.git(["rev-parse", "HEAD"])
  await recordSliceCommit(owned.ctx, owned.task, recorded, {
    slices: [1],
    replace: false,
  })
  // QualityLayer filled the build records after the plan's commit: a person commits it before
  // moving to another branch.
  await repo.git(["add", "--", "docs/plans"])
  await repo.git(["commit", "--quiet", "--allow-empty", "-m", "docs: the cards as filled"])
  await repo.git(["checkout", "--quiet", "main"])
  await commit("src/other.ts", "export const other = 1\n", "other: someone else's work")
  await repo.git(["checkout", "--quiet", "feature"])
  if (how === "rebase") {
    await repo.git(["rebase", "--quiet", "main"])
    const current = await taskOf(trace.taskSlug)
    const rebasedHead = await repo.git(["rev-parse", "HEAD"])
    const receipts = Bun.file(join(current.task.runtimeDir, "slice-commits.json"))
    const before = await receipts.text()
    const historical = await taskChanges(current.ctx, `${current.task.repoId}~${trace.taskSlug}`)
    if (!historical.ok) throw new Error(historical.error.message)
    expect(historical.data.changeScope?.history).toBe("registered")
    expect(historical.data.commits.map((commit) => commit.sha)).toEqual([recorded])
    expect(historical.data.files.map((file) => file.path)).toEqual(["src/built.ts"])
    expect(historical.data.files[0]?.parts?.[0]?.label).toMatch(/^Historical · /)
    expect(await repo.git(["rev-parse", "HEAD"])).toBe(rebasedHead)
    expect(await receipts.text()).toBe(before)
    await expect(taskCommitDiff(current.ctx, current.task)).rejects.toBeInstanceOf(
      TaskReviewHistoryError,
    )
    const rewritten = await repo.git(["log", "-1", "--format=%H", "--grep=^build: the flag$"])
    await recordSliceCommit(current.ctx, current.task, rewritten, {
      slices: [1],
      replace: true,
    })
  } else await repo.git(["merge", "--quiet", "--no-edit", "main"])
  return { slug: trace.taskSlug }
}

async function taskOf(slug: string): Promise<{ ctx: ReturnType<typeof realCtx>; task: Task }> {
  const ctx = realCtx({ cwd: repo.repo, env: repo.env })
  const where = await resolveRepo(ctx)
  if (!where.ok) throw new Error(where.error.message)
  const task = await resolveTask(ctx, where.data, slug)
  if (task === null) throw new Error("no task")
  return { ctx, task }
}

/** The task's README with its recorded base set to `sha`, as if the build had started there. */
async function startedAt(task: Task, sha: string): Promise<void> {
  const path = readmePath(task)
  await Bun.write(path, (await Bun.file(path).text()).replace(/^base: .*$/m, `base: ${sha}`))
}

describe("the build's commits follow its branch, not the commit it started on", () => {
  for (const how of ["rebase", "merge"] as const) {
    test(`after a ${how} of a moved main, the commit list, the revision and the pull request's changes are the build's own`, async () => {
      const { slug } = await buildWithMovedMain(how)
      const { ctx, task } = await taskOf(slug)
      const outline = parseCards(
        await Bun.file(join(taskFolder(repo.repo, slug), "agents", "02-implement.md")).text(),
      )

      const subjects = (await buildCommits(ctx, task, outline)).map((c) => c.subject)
      expect(subjects).toContain("build: the flag")
      expect(subjects).not.toContain("other: someone else's work")
      expect(subjects.some((s) => s.startsWith("Merge "))).toBe(false)

      const project = (await listProjects(ctx))[0]
      if (!project) throw new Error("no project")
      const listed = await taskChanges(ctx, `${project.id}~${slug}`)
      if (!listed.ok) throw new Error(listed.error.message)
      expect(listed.data.changeScope?.history).toBeUndefined()
      const paths = listed.data.files.map((f) => f.path)
      expect(paths).toContain("src/built.ts")
      expect(paths).not.toContain("src/other.ts")
      expect(listed.data.commits.map((c) => c.subject)).not.toContain("other: someone else's work")

      // The revision is that of a build that started on the newer main: main's commit is not in it.
      const revision = await buildRevision(ctx, task)
      const recorded = String(
        (await Bun.file(readmePath(task)).text()).match(/^base: (.*)$/m)?.[1] ?? "",
      )
      await startedAt(task, await repo.git(["rev-parse", "main"]))
      const onNewMain = await buildRevision(realCtx({ cwd: repo.repo, env: repo.env }), task)
      await startedAt(task, recorded)
      expect(revision).toBe(onNewMain)
    })
  }

  test("the README records the branch the build started from beside its commit", async () => {
    await repo.git(["checkout", "--quiet", "-b", "feature"])
    const trace = await runAgent(repo, "add a --version flag", { build: true, stopAt: "implement" })
    const { task } = await taskOf(trace.taskSlug)
    const readme = await Bun.file(readmePath(task)).text()
    expect(readme).toMatch(/^base: [0-9a-f]{40}$/m)
    expect(readme).toMatch(/^base_ref: main$/m)
    expect(readme).toMatch(/^branch: feature$/m)
  })
})
