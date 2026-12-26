// Landing by a merged pull request or by the person (Mark as merged), a task built on the base branch,
// tasks from before the record, and the App's cheap view beside the poll's detection. Real git in
// temporary repositories and a recorded pull request; no network.

import { describe, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import {
  approveChange,
  landingPath,
  landingState,
  landingView,
  markMerged,
  noteOwnCommit,
  recordApproval,
} from "../../src/core/ship/landing.ts"
import { unknownPath } from "../../src/core/ship/landing-record.ts"
import { writePullRequestRecord } from "../../src/core/ship/pr-record.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import {
  approvedBranch,
  commit,
  ctx,
  git,
  landingRepo,
  repo,
  sha,
  task,
} from "../helpers/landingRepo.ts"

landingRepo()

describe("landed by a pull request or by the person", () => {
  const mergedPull = (head: string) =>
    writePullRequestRecord(ctx, task, {
      url: "https://github.com/acme/app/pull/7",
      number: 7,
      state: "merged",
      head,
      base: "main",
      branch: "ql/feature",
      checks: [],
      threads: [],
      changesRequested: false,
      reviewers: [],
      stats: null,
      readAt: 1,
    })

  test("a merged pull request whose head holds the approved work and the branch lands it", async () => {
    const { approved } = await approvedBranch()
    await mergedPull(approved)
    expect((await landingState(ctx, task))?.how).toBe("pull-request")
  })

  test("a commit pushed after the merge keeps it landing, with the change listed", async () => {
    const { approved } = await approvedBranch()
    await mergedPull(approved)
    const after = await commit("late.txt", "x\n", "after the merge")
    const state = await landingState(ctx, task)
    expect(state?.state).toBe("landing")
    expect(state?.since.map((c) => c.sha)).toEqual([after])
  })

  test("a merged record kept from an earlier approval does not land a new one", async () => {
    const { approved } = await approvedBranch()
    await mergedPull(approved)
    await commit("again.txt", "x\n", "reopened work")
    await recordApproval(ctx, task, "ql/feature")
    expect((await landingState(ctx, task))?.state).toBe("landing")
  })

  test("a pull request merged into another branch has not landed in the base", async () => {
    const { approved } = await approvedBranch()
    await writePullRequestRecord(ctx, task, {
      url: "https://github.com/acme/app/pull/8",
      number: 8,
      state: "merged",
      head: approved,
      base: "staging",
      branch: "ql/feature",
      checks: [],
      threads: [],
      changesRequested: false,
      reviewers: [],
      stats: null,
      readAt: 1,
    })
    expect((await landingState(ctx, task))?.state).toBe("landing")
  })

  test("a merged record with no readable head falls back to what git shows", async () => {
    await approvedBranch()
    await mergedPull("")
    expect((await landingState(ctx, task))?.state).toBe("landing")
  })

  test("an open pull request does not land it", async () => {
    await approvedBranch()
    await writePullRequestRecord(ctx, task, {
      url: "https://github.com/acme/app/pull/7",
      number: 7,
      state: "open",
      head: "",
      base: "main",
      branch: "ql/feature",
      checks: [],
      threads: [],
      changesRequested: false,
      reviewers: [],
      stats: null,
      readAt: 1,
    })
    expect((await landingState(ctx, task))?.state).toBe("landing")
  })

  test("Mark as merged lands it by the person, once", async () => {
    await approvedBranch()
    const first = await markMerged(ctx, task)
    expect(first.ok && first.data.how).toBe("person")
    const at = first.ok ? first.data.at : undefined
    const again = await markMerged(ctx, task)
    expect(again.ok && again.data.how).toBe("person")
    expect(again.ok && again.data.at).toBe(at)
  })

  test("Mark as merged on a task that is not shipped is refused", async () => {
    await approvedBranch()
    const result = await markMerged(ctx, { ...task, stage: "verify" })
    expect(result.ok).toBe(false)
  })

  test("a landing stays landed when the base later moves back", async () => {
    await approvedBranch()
    await git("switch", "--quiet", "main")
    const before = await sha("main")
    await git("merge", "--quiet", "--no-ff", "-m", "merge", "ql/feature")
    expect((await landingState(ctx, task))?.how).toBe("contains")
    await git("reset", "--quiet", "--hard", before)
    const state = await landingState(ctx, task)
    expect(state?.state).toBe("landed")
    expect(state?.how).toBe("contains")
    expect(JSON.parse(await Bun.file(landingPath(task)).text()).landed.how).toBe("contains")
  })

  test("the first rule that holds is the one recorded", async () => {
    await approvedBranch()
    await markMerged(ctx, task)
    await git("switch", "--quiet", "main")
    await git("merge", "--quiet", "--ff-only", "ql/feature")
    expect((await landingState(ctx, task))?.how).toBe("person")
  })
})

describe("built on the base branch", () => {
  test("in a repository without a remote its commit on the base is the end of it", async () => {
    await commit("feature.txt", "one\n", "feature: one")
    await recordApproval(ctx, task, "main")
    expect((await landingState(ctx, task))?.how).toBe("contains")
  })

  test("with a remote that never got the base, the person can still say it landed", async () => {
    await git("remote", "add", "origin", join(repo.root, "nowhere.git"))
    await commit("feature.txt", "one\n", "feature: one")
    await recordApproval(ctx, task, "main")
    expect(await landingState(ctx, task)).toMatchObject({ state: "landing", pushTo: "origin/main" })
    const result = await markMerged(ctx, task)
    expect(result.ok && result.data.how).toBe("person")
  })

  test("with an upstream it lands when the base's upstream holds the approved head", async () => {
    await repo.withRemote()
    await git("branch", "--set-upstream-to=origin/main", "main")
    await commit("feature.txt", "one\n", "feature: one")
    await recordApproval(ctx, task, "main")
    expect((await landingState(ctx, task))?.state).toBe("landing")
    await git("push", "--quiet", "origin", "main")
    const state = await landingState(ctx, task)
    expect(state?.state).toBe("landed")
    expect(state?.how).toBe("contains")
  })
})

describe("a task from before the record", () => {
  test("nothing to read counts as landed, so history does not change", async () => {
    await approvedBranch()
    await Bun.file(landingPath(task)).delete()
    const state = await landingState(ctx, task)
    expect(state?.state).toBe("landed")
    expect(state?.how).toBe("legacy")
  })

  test("a record that failed to be written or cannot be read is landing, not a task from before", async () => {
    await mkdir(task.runtimeDir, { recursive: true })
    await Bun.write(unknownPath(task), "2026-11-03T10:00:00.000Z\n")
    const unknown = await landingView(ctx, task)
    expect(unknown?.state).toBe("landing")
    expect(unknown?.approvedHead).toBeNull()
    const marked = await markMerged(ctx, task)
    expect(marked.ok && marked.data.how).toBe("person")
    expect(await Bun.file(unknownPath(task)).exists()).toBe(false)

    await Bun.write(landingPath(task), "{ not json")
    await Bun.file(join(task.runtimeDir, "landing.json")).exists()
    expect((await landingState(ctx, task))?.state).toBe("landing")
  })

  test("an older task stays closed, merged or not, without reading git", async () => {
    await git("switch", "--quiet", "-c", "ql/feature")
    const first = await commit("feature.txt", "one\n", "feature: one")
    const second = await commit("feature.txt", "one\ntwo\n", "feature: two")
    await patchReadme(ctx, task, { commits: [first, second], branch: "ql/feature" })
    expect((await landingState(ctx, task))?.how).toBe("legacy")
    expect((await landingView(ctx, task))?.how).toBe("legacy")
    await git("switch", "--quiet", "main")
    await git("merge", "--quiet", "--ff-only", "ql/feature")
    expect((await landingState(ctx, task))?.how).toBe("legacy")
  })
})

describe("the App's view and the poll's detection", () => {
  test("the view never detects; detection lands it once git shows the merge", async () => {
    const { approved } = await approvedBranch()
    await git("switch", "--quiet", "main")
    await git("merge", "--quiet", "--squash", "ql/feature")
    await git("commit", "--quiet", "-m", "squash")
    expect((await landingView(ctx, task))?.state).toBe("landing")
    expect((await landingState(ctx, task))?.how).toBe("same-tree")
    expect((await landingView(ctx, task))?.state).toBe("landed")
    expect((await landingView(ctx, task))?.approvedHead).toBe(approved)
  })

  /** The same files, with `first` done just before the record is locked: another window was faster. */
  const after = (first: () => Promise<unknown>): typeof ctx => {
    let waiting: typeof first | null = first
    const withLock: typeof ctx.fs.withLock = async (path, action, options) => {
      const now = waiting
      waiting = null
      await now?.()
      return ctx.fs.withLock(path, action, options)
    }
    return { ...ctx, fs: { ...ctx.fs, withLock } }
  }

  test("the person's Mark as merged survives a detection that began before it", async () => {
    await approvedBranch()
    await git("switch", "--quiet", "main")
    await git("merge", "--quiet", "--ff-only", "ql/feature")
    await landingState(
      after(() => markMerged(ctx, task)),
      task,
    )
    expect((await landingView(ctx, task))?.how).toBe("person")
    const record = JSON.parse(await Bun.file(landingPath(task)).text())
    expect(record.landed.how).toBe("person")
  })

  test("Approve change on an approval that was replaced meanwhile is refused", async () => {
    await approvedBranch()
    const later = await commit("feature.txt", "three\n", "feature: three")
    const again = after(() => recordApproval(ctx, task, "ql/feature"))
    const refused = await approveChange(again, task, later)
    expect(!refused.ok && refused.error.message).toContain("The approval changed.")
  })

  test("a branch reset to the base without the approved work is not landed but rewritten", async () => {
    await approvedBranch()
    await git("reset", "--quiet", "--hard", "main")
    const state = await landingState(ctx, task)
    expect(state?.state).toBe("landing")
    expect(state?.rewritten).toBe(true)
  })

  test("a task built on the base takes no later commit on the base as its change", async () => {
    await git("remote", "add", "origin", join(repo.root, "nowhere.git"))
    const approved = await commit("on-main.txt", "a\n", "feature on main")
    await recordApproval(ctx, task, "main")
    const other = await commit("other.txt", "b\n", "someone else's commit")
    const state = await landingState(ctx, task)
    expect(state?.since).toEqual([])
    expect(state?.rewritten).toBeUndefined()
    expect(state?.approvedHead).toBe(approved)
    const refused = await approveChange(ctx, task, other)
    expect(!refused.ok && refused.error.message).toContain("built on main")

    // The task's own fix after the approval (`commit fix` notes it) is its change; others' are not.
    const fix = await commit("on-main.txt", "a\nb\n", "fix: wording")
    await noteOwnCommit(ctx, task, fix)
    await commit("third.txt", "c\n", "another person's commit")
    const pending = await landingState(ctx, task)
    expect(pending?.since.map((c) => c.sha)).toEqual([fix])
    expect((await approveChange(ctx, task, other)).ok).toBe(false)
    expect((await approveChange(ctx, task, fix)).ok).toBe(true)
    const approvedFix = await landingState(ctx, task)
    expect(approvedFix?.approvedHead).toBe(fix)
    expect(approvedFix?.since).toEqual([])
  })

  test("an unchanged checkout is not asked again", async () => {
    await approvedBranch()
    expect((await landingState(ctx, task))?.state).toBe("landing")
    const record = JSON.parse(await Bun.file(landingPath(task)).text())
    expect(typeof record.checked).toBe("string")
    expect((await landingState(ctx, task))?.state).toBe("landing")
  })
})
