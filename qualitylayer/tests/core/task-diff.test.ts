import { expect, test } from "bun:test"
import { join } from "node:path"
import { buildBase } from "../../src/core/git/base.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { judgeInputs } from "../../src/core/git/judge-inputs.ts"
import { taskCommitDiff, taskDiffArgs } from "../../src/core/git/task-diff.ts"
import { workflowChanges } from "../../src/core/git/workflow-changes.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { prepareJudgeAdmission } from "../../src/core/verification.ts"
import { workflowProjection, workflowReviewSource } from "../../src/server/workflow-review.ts"
import { world } from "../helpers/lastingWorld.ts"
import { present } from "../helpers/present.ts"

test("task review includes both owned patches and excludes an interleaved hunk in the same file", async () => {
  const w = await world()
  try {
    const repo = await w.repo("owned-review")
    await repo.write({ "shared.txt": "first\nsecond\nthird\n" })
    await repo.commit("base")
    const task = await repo.task("review only this task")
    await repo.write({ "shared.txt": "first-owned\nsecond\nthird\n" })
    const one = await repo.commit("owned one")
    await recordSliceCommit(repo.ctx, task, one)
    await repo.write({
      "shared.txt": "first-owned\nsecond-foreign\nthird\n",
      "foreign.txt": "other task\n",
    })
    const foreign = await repo.commit("other task")
    await repo.write({ "shared.txt": "first-owned\nsecond-foreign\nthird-owned\n" })
    const two = await repo.commit("owned two")
    await recordSliceCommit(repo.ctx, task, two)
    const diff = await taskCommitDiff(repo.ctx, task)
    expect(diff?.commits).toEqual([one, two])
    expect(diff?.files).toEqual(["shared.txt"])
    const patch = await repo.ctx.git.run(repo.dir, taskDiffArgs(present(diff, "diff").commits))
    expect(patch.code).toBe(0)
    expect(patch.stdout).toContain("+first-owned")
    expect(patch.stdout).toContain("+third-owned")
    expect(patch.stdout).not.toContain("+second-foreign")
    expect(patch.stdout).not.toContain("foreign.txt")
    expect(diff?.command).not.toContain(foreign)
    expect((await taskCommitDiff(repo.ctx, task, { since: one }))?.commits).toEqual([two])
    expect((await taskCommitDiff(repo.ctx, task, { until: one }))?.commits).toEqual([one])
    const browse = await workflowProjection(repo.ctx, task, { browse: true, metadata: true })
    expect(browse).toMatchObject({ ok: true, data: { commits: [one, two] } })
    expect(browse.ok && browse.data.history).toBeUndefined()
  } finally {
    await w.cleanup()
  }
})

test("a task commit outside the candidate's history cannot become a review patch", async () => {
  const w = await world()
  try {
    const repo = await w.repo("rewritten-review")
    const base = await repo.git("rev-parse", "HEAD")
    const task = await repo.task("preserve review ancestry")
    await repo.write({ "owned.txt": "task work\n" })
    const own = await repo.commit("owned task")
    await recordSliceCommit(repo.ctx, task, own)
    const receipt = Bun.file(join(task.runtimeDir, "slice-commits.json"))
    const original = await receipt.text()
    expect((await taskCommitDiff(repo.ctx, task))?.commits).toEqual([own])
    await repo.git("reset", "--hard", base.trim())
    await repo.write({ "unregistered.txt": "another task's current change\n" })
    await repo.commit("unregistered replacement")
    await expect(taskCommitDiff(repo.ctx, task)).rejects.toThrow("not on the candidate's history")
    const response = await workflowProjection(repo.ctx, task)
    expect(response.ok).toBe(false)
    if (!response.ok) {
      expect(response.error.message).toContain(own.slice(0, 12))
      expect(response.error.message).toContain("qualitylayer verify judge")
      expect(response.error.message).toContain("Earlier verification remains historical")
    }
    const browsed = await workflowProjection(repo.ctx, task, { browse: true, metadata: true })
    if (!browsed.ok) throw new Error(browsed.error.message)
    const [file] = browsed.data.files
    expect(browsed.data.history).toBe("registered")
    expect(browsed.data.files.map(({ path }) => path)).toEqual(["owned.txt"])
    const stamp = file?.parts?.[0]?.stamp
    expect(file?.parts?.[0]?.label).toBe(`Historical · ${own.slice(0, 8)}`)
    if (!stamp) throw new Error("Expected the recorded historical source identity")
    const patch = await workflowProjection(repo.ctx, task, {
      browse: true,
      page: { path: "owned.txt" },
    })
    expect(patch).toMatchObject({
      ok: true,
      data: { page: { diff: expect.stringContaining("+task work") } },
    })
    expect(
      await workflowReviewSource(repo.ctx, task, { path: "owned.txt", side: "new", stamp }),
    ).toMatchObject({
      ok: true,
      data: { content: "task work\n" },
    })
    expect(
      await workflowReviewSource(repo.ctx, task, { path: "unregistered.txt", side: "new", stamp }),
    ).toMatchObject({ ok: false })
    expect(await receipt.text()).toBe(original)
  } finally {
    await w.cleanup()
  }
})

test("issue 232: a rebuilt child reads its registered squash and names stale history without changing receipts", async () => {
  const w = await world()
  try {
    const repo = await w.repo("squashed-parent-review")
    await repo.git("checkout", "-qb", "parent")
    await repo.write({ "parent.txt": "parent one\n" })
    await repo.commit("parent one")
    await repo.write({ "parent.txt": "parent two\n" })
    const parent = await repo.commit("parent two")
    await repo.git("checkout", "-qb", "child")
    const task = await repo.task("child after a parent squash")
    await patchReadme(repo.ctx, task, { base: parent, base_ref: "main", branch: "child" })
    await repo.write({ "one.txt": "owned one\n" })
    const one = await repo.commit("child one")
    await recordSliceCommit(repo.ctx, task, one)
    await repo.write({ "two.txt": "owned two\n" })
    const two = await repo.commit("child two")
    await recordSliceCommit(repo.ctx, task, two)
    await repo.git("checkout", "--quiet", "main")
    await repo.write({ "foreign-main.txt": "another mainline change\n" })
    await repo.commit("unrelated mainline work")
    await repo.git("merge", "--squash", "parent")
    const base = await repo.commit("squashed parent")
    await repo.git("checkout", "--quiet", "child")
    await repo.git("rebase", "--onto", "main", parent, "child")
    await repo.git("reset", "--soft", base)
    await repo.commit("squashed child")
    await repo.git("commit", "--amend", "--no-edit", "-m", "amended child squash")
    const current = (await repo.git("rev-parse", "HEAD")).trim()
    const receipts = JSON.stringify([one, two, current])
    await Bun.write(join(task.runtimeDir, "slice-commits.json"), receipts)
    expect(
      (await repo.ctx.git.run(repo.dir, ["merge-base", "--is-ancestor", parent, "HEAD"])).code,
    ).toBe(1)
    expect(await buildBase(repo.ctx, task)).toBe(base)
    await expect(judgeInputs(repo.ctx, task)).rejects.toThrow()
    const admission = await prepareJudgeAdmission(repo.ctx, task)
    expect(admission.source).toBeNull()
    expect(admission.head).toBe(current)
    expect(admission.note).toContain("Read and run the current working tree")
    expect(await Bun.file(join(task.runtimeDir, "slice-commits.json")).text()).toBe(receipts)

    await expect(taskCommitDiff(repo.ctx, task)).rejects.toThrow("not on the candidate's history")
    const diff = await taskCommitDiff(repo.ctx, task, { history: "report" })
    expect(diff?.commits).toEqual([current])
    expect(diff?.files).toEqual(["one.txt", "two.txt"])
    expect(diff).toMatchObject({ staleCommits: [one, two] })
    const patch = await repo.ctx.git.run(repo.dir, taskDiffArgs(present(diff, "diff").commits))
    expect(patch.code).toBe(0)
    expect(patch.stdout).toContain("+owned one")
    expect(patch.stdout).toContain("+owned two")
    expect(patch.stdout).not.toContain("foreign-main.txt")
    expect(patch.stdout).not.toContain("parent.txt")
    const view = await workflowChanges(repo.ctx, task)
    expect(view.files.map((file) => file.path).sort()).toEqual(["one.txt", "two.txt"])
    expect(view.pending.map((entry) => entry.path)).toEqual(
      [one, two].map((sha) => `Commit ${sha.slice(0, 12)}`),
    )
    expect(await Bun.file(join(task.runtimeDir, "slice-commits.json")).text()).toBe(receipts)
    const served = await workflowProjection(repo.ctx, task)
    expect(served.ok).toBe(true)
    if (served.ok) expect(served.data.commits).toEqual([current])
    const browsed = await workflowProjection(repo.ctx, task, { browse: true, metadata: true })
    expect(browsed).toMatchObject({ ok: true, data: { commits: [current] } })
    expect(browsed.ok && browsed.data.history).toBeUndefined()
    expect(
      (await taskCommitDiff(repo.ctx, task, { since: current, history: "report" }))?.commits,
    ).toEqual([])
    await expect(taskCommitDiff(repo.ctx, task)).rejects.toThrow("not on the candidate's history")
  } finally {
    await w.cleanup()
  }
})

test("a pruned registered object never becomes a branch-wide patch", async () => {
  const w = await world()
  try {
    const repo = await w.repo("unavailable-registered-patch")
    const task = await repo.task("Read surviving history")
    const missing = "f".repeat(40)
    const receipt = Bun.file(join(task.runtimeDir, "slice-commits.json"))
    await Bun.write(receipt, JSON.stringify([missing]))
    await repo.write({ "foreign.txt": "unrelated branch contents\n" })
    await repo.commit("unrelated branch edit")
    await expect(taskCommitDiff(repo.ctx, task)).rejects.toThrow("unavailable")
    const unavailable = await workflowProjection(repo.ctx, task, { browse: true, metadata: true })
    expect(unavailable).toMatchObject({
      ok: true,
      data: {
        files: [],
        history: "unavailable",
        pending: [
          {
            path: `Commit ${missing.slice(0, 12)}`,
            reason: "This registered patch is unavailable.",
          },
        ],
      },
    })
    await repo.write({ "owned.txt": "registered current patch\n" })
    const current = await repo.commit("task edit")
    await Bun.write(receipt, JSON.stringify([missing, current]))
    const partial = await workflowProjection(repo.ctx, task, { browse: true, metadata: true })
    if (!partial.ok) throw new Error(partial.error.message)
    expect(partial.data.history).toBeUndefined()
    expect(partial.data.files.map(({ path }) => path)).toEqual(["owned.txt"])
    expect(partial.data.pending.map(({ path }) => path)).toEqual([`Commit ${missing.slice(0, 12)}`])
    expect(await receipt.text()).toBe(JSON.stringify([missing, current]))
  } finally {
    await w.cleanup()
  }
})
