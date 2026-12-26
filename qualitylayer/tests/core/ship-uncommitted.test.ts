// An approval of work nobody committed yet, which is what the workflow leaves: it never counts as
// landed, the commit that takes in the approved files becomes the approved one, and a record an
// earlier version wrote wrongly puts itself right. Real git in temporary repositories; no network.

import { beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import {
  approveChange,
  landingPath,
  landingState,
  landingView,
  recordApproval,
} from "../../src/core/ship/landing.ts"
import { diffFromApproved } from "../../src/core/ship/landing-diff.ts"
import { writePullRequestRecord } from "../../src/core/ship/pr-record.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { commit, ctx, git, landingRepo, repo, sha, task } from "../helpers/landingRepo.ts"
import { plan } from "../helpers/publishRepo.ts"

landingRepo()

const write = (file: string, text: string) => Bun.write(join(repo.repo, file), text)
const record = async () => JSON.parse(await Bun.file(landingPath(task)).text())

let start = ""
beforeEach(async () => {
  await commit("calc.py", "minus\n", "calc")
  await commit("old.py", "old\n", "old")
  start = await sha("HEAD")
  await patchReadme(ctx, task, { base: start })
})

/** Three approved files on a branch of their own, none of them committed: changed, new and deleted. */
async function approvedUncommitted(branch = "ql/feature"): Promise<void> {
  if (branch !== "main") await git("switch", "--quiet", "-c", branch)
  await write("calc.py", "plus\n")
  await write("mean.py", "mean\n")
  await Bun.file(join(repo.repo, "old.py")).delete()
  await recordApproval(ctx, task, branch)
}

const commitAll = async (message: string) => {
  await git("add", "calc.py", "mean.py", "old.py")
  await git("commit", "--quiet", "-m", message)
  return sha("HEAD")
}

const FILES = ["calc.py", "mean.py", "old.py"]

describe("approved, not committed", () => {
  test("is never landed, and names the files", async () => {
    await approvedUncommitted()
    const state = await landingState(ctx, task)
    expect(state).toMatchObject({
      state: "landing",
      approvedHead: start,
      uncommitted: { files: FILES, gone: false },
      since: [],
    })
    expect((await landingState(ctx, task))?.state).toBe("landing")
    expect((await landingView(ctx, task))?.uncommitted?.files).toEqual(FILES)
  })

  test("a commit of exactly the approved files becomes the approved one, without another approval", async () => {
    await approvedUncommitted()
    const made = await commitAll("feature")
    const state = await landingView(ctx, task)
    expect(state).toMatchObject({ state: "landing", approvedHead: made, since: [] })
    expect(state?.uncommitted).toBeUndefined()
    await git("switch", "--quiet", "main")
    await git("merge", "--quiet", "--no-ff", "-m", "merge", "ql/feature")
    expect((await landingState(ctx, task))?.how).toBe("contains")
  })

  test("the files committed one after the other count from the commit that holds them all", async () => {
    await approvedUncommitted()
    await git("add", "calc.py", "mean.py")
    await git("commit", "--quiet", "-m", "first")
    expect((await landingView(ctx, task))?.uncommitted?.files).toEqual(["old.py"])
    await git("add", "old.py")
    await git("commit", "--quiet", "-m", "second")
    expect(await landingView(ctx, task)).toMatchObject({
      approvedHead: await sha("HEAD"),
      since: [],
    })
  })

  test("a commit that holds something else than was approved is a change since the approval", async () => {
    await approvedUncommitted()
    await write("calc.py", "times\n")
    const made = await commitAll("feature, changed")
    const state = await landingView(ctx, task)
    expect(state?.approvedHead).toBe(start)
    expect(state?.since.map((c) => c.sha)).toEqual([made])
    expect((await approveChange(ctx, task, made)).ok).toBe(true)
    const approved = await landingView(ctx, task)
    expect(approved).toMatchObject({ approvedHead: made, since: [] })
    expect(approved?.uncommitted).toBeUndefined()
  })

  test("a commit that takes a file along the person never saw is a change since the approval", async () => {
    await approvedUncommitted()
    await write("secret.txt", "unseen\n")
    await git("add", "secret.txt")
    const made = await commitAll("feature and more")
    const state = await landingView(ctx, task)
    expect(state?.since.map((c) => c.sha)).toEqual([made])
    expect(state?.uncommitted).toBeUndefined()
  })

  test("a squash merge of the committed branch lands it, the branch deleted", async () => {
    await approvedUncommitted()
    await commitAll("feature")
    await git("switch", "--quiet", "main")
    await git("merge", "--quiet", "--squash", "ql/feature")
    await git("commit", "--quiet", "-m", "feature (#1)")
    await git("branch", "-D", "ql/feature")
    expect((await landingState(ctx, task))?.how).toBe("same-tree")
  })

  test("a reset that throws the files away is not landed either, and says they are gone", async () => {
    await approvedUncommitted()
    await git("add", "-A", ":!docs")
    await git("reset", "--quiet", "--hard")
    expect(await landingState(ctx, task)).toMatchObject({
      state: "landing",
      uncommitted: { files: FILES, gone: true },
    })
  })

  test("a pull request merged meanwhile did not carry them", async () => {
    await plan(FILES)
    await git("switch", "--quiet", "-c", "ql/feature")
    const head = await commit("first.py", "first\n", "first")
    await approvedUncommitted("ql/files")
    await writePullRequestRecord(ctx, task, {
      ...{ url: "https://github.com/acme/app/pull/7", number: 7, state: "merged", head },
      ...{ base: "main", branch: "ql/files", checks: [], threads: [] },
      ...{ changesRequested: false, reviewers: [], stats: null, readAt: 1 },
    })
    expect(await landingState(ctx, task)).toMatchObject({
      state: "landing",
      uncommitted: { files: FILES },
    })
  })

  test("another session's changed files are not this task's while it knows its own", async () => {
    const cards = join(task.dir, "agents", "02-implement.md")
    await Bun.write(
      cards,
      "# Build\n\n## Task cards\n\n### Slice 1: one\n\n- [x] T1 one\n\n#### T1\n- **Objective:** one\n- **Files:** `calc.py`\n",
    )
    await git("switch", "--quiet", "-c", "ql/feature")
    await write("calc.py", "plus\n")
    await write("theirs.txt", "someone else\n")
    await recordApproval(ctx, task, "ql/feature")
    expect((await landingState(ctx, task))?.uncommitted?.files).toEqual(["calc.py"])
  })
})

describe("directly on the base", () => {
  test("it waits for a commit, then in a repository without a remote it is done", async () => {
    await approvedUncommitted("main")
    const waiting = await landingState(ctx, task)
    expect(waiting).toMatchObject({ state: "landing", uncommitted: { files: FILES } })
    await commit("other.txt", "x\n", "someone else's commit")
    expect((await landingState(ctx, task))?.uncommitted?.files).toEqual(FILES)
    const made = await commitAll("feature")
    expect(await landingState(ctx, task)).toMatchObject({ state: "landed", approvedHead: made })
  })

  test("with a remote it then waits for the push", async () => {
    await repo.withRemote()
    await git("push", "--quiet", "-u", "origin", "main")
    await approvedUncommitted("main")
    expect((await landingState(ctx, task))?.state).toBe("landing")
    await commitAll("feature")
    const committed = await landingState(ctx, task)
    expect(committed).toMatchObject({ state: "landing", pushTo: "origin/main" })
    expect(committed?.uncommitted).toBeUndefined()
    await git("push", "--quiet", "origin", "main")
    expect((await landingState(ctx, task))?.how).toBe("contains")
  })

  test("a branch made for the commit afterwards is the one a pull request comes from", async () => {
    await approvedUncommitted("main")
    await git("switch", "--quiet", "-c", "ql/later")
    const made = await commitAll("feature")
    expect(await landingView(ctx, task)).toMatchObject({ approvedHead: made, branch: "ql/later" })
  })
})

test("a build that changed nothing has nothing to merge", async () => {
  await git("switch", "--quiet", "-c", "ql/feature")
  await recordApproval(ctx, task, "ql/feature")
  expect(await landingState(ctx, task)).toMatchObject({ state: "landing", unchanged: true })
})

describe("a record of an earlier version", () => {
  const asBefore = async () => {
    const { change: _none, ...rest } = await record()
    await Bun.write(
      landingPath(task),
      `${JSON.stringify({ ...rest, landed: { how: "contains", at: 5 } })}\n`,
    )
  }

  test("takes back a landing that only saw the commit the build started from", async () => {
    await approvedUncommitted()
    await asBefore()
    expect(await landingView(ctx, task)).toMatchObject({
      state: "landing",
      uncommitted: { files: FILES, gone: false },
    })
    expect((await record()).landed).toBeNull()
    await commitAll("feature")
    expect((await landingState(ctx, task))?.state).toBe("landing")
  })

  test("says nothing of what its open files held, so the person approves them as they are now", async () => {
    await approvedUncommitted()
    await asBefore()
    await write("calc.py", "never seen by the person\n")
    const state = await landingView(ctx, task)
    expect(state?.uncommitted?.changed?.sort()).toEqual(FILES)
    const { open } = (await record()).change
    const { files } = await diffFromApproved(ctx, repo.repo, open, 1_000_000)
    expect(files.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "calc.py", added: 1, removed: 1 },
      { path: "mean.py", added: 1, removed: 0 },
      { path: "old.py", added: 0, removed: 0 },
    ])
    const seen = state?.uncommitted?.now ?? ""
    expect((await approveChange(ctx, task, seen)).ok).toBe(true)
    expect((await landingView(ctx, task))?.uncommitted).toEqual({ files: FILES, gone: false })
    const made = await commitAll("feature")
    expect(await landingView(ctx, task)).toMatchObject({ approvedHead: made, since: [] })
  })

  test("a commit made of its open files without that is a change since the approval", async () => {
    await approvedUncommitted()
    await asBefore()
    await landingView(ctx, task)
    const made = await commitAll("feature")
    const state = await landingView(ctx, task)
    expect(state?.approvedHead).toBe(start)
    expect(state?.since.map((each) => each.sha)).toEqual([made])
  })

  test("keeps a landing of committed work, and reads it only once", async () => {
    await git("switch", "--quiet", "-c", "ql/feature")
    await commit("calc.py", "plus\n", "feature")
    await recordApproval(ctx, task, "ql/feature")
    await asBefore()
    expect(await landingView(ctx, task)).toMatchObject({ state: "landed", how: "contains", at: 5 })
    expect((await record()).change).toEqual({ committed: true, open: {} })
  })

  test("lands again by itself when the work was committed and merged later", async () => {
    await approvedUncommitted()
    await asBefore()
    await commitAll("feature")
    await git("switch", "--quiet", "main")
    await git("merge", "--quiet", "--no-ff", "-m", "merge", "ql/feature")
    expect((await landingState(ctx, task))?.state).toBe("landed")
  })
})
