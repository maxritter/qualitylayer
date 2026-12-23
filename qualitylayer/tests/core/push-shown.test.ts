// The two pushes after the approval besides the Create pull request sheet: Push the fix, and an approval
// that opens the pull request. Each sends the commit the person was shown, to the place they were shown,
// and nothing when either moved. Real git with bare remotes; `gh` is a script over a state folder.

import { beforeEach, describe, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { pullRequestLife, pushFix } from "../../src/core/ship/pr-life.ts"
import { createPullRequest, pullRequestOf } from "../../src/core/ship/pull-request.ts"
import { pushTarget } from "../../src/core/ship/push-target.ts"
import type { Ctx } from "../../src/ctx.ts"
import { realCtx } from "../../src/ctx.ts"
import { type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import {
  approvedBranch,
  commit,
  git,
  landingRepo,
  repo,
  sha,
  task,
} from "../helpers/landingRepo.ts"

landingRepo()

const BRANCH = "ql/feature"
let gh: FakeGh
let ctx: Ctx
let approved = ""
let origin = ""

beforeEach(async () => {
  await commit("README.md", "one\n", "init")
  origin = await repo.withRemote()
  gh = installFakeGh(repo.root)
  const env = { ...repo.env, PATH: `${gh.bin}${delimiter}${repo.env.PATH}` }
  ctx = realCtx({ env, cwd: repo.repo })
  approved = (await approvedBranch()).approved
  task.branch = BRANCH
  task.title = "Add a feature"
  // The person's own settings would send tags along; nobody is shown those.
  await git("config", "push.followTags", "true")
  await git("tag", "-a", "-m", "private", "private-tag")
})

const heads = (remote: string) => git("ls-remote", remote)

async function bare(name: string): Promise<string> {
  const path = join(repo.root, name)
  await mkdir(path, { recursive: true })
  await git("init", "--quiet", "--bare", path)
  return path
}

describe("an approval that opens the pull request", () => {
  const given = async () => ({ head: approved, to: (await pushTarget(ctx, repo.repo)).id })

  test("sends the approved commit alone, to where the choice said", async () => {
    const choice = await given()
    const later = await commit("feature.txt", "later\n", "after the approval")
    const made = await createPullRequest(ctx, task, choice)
    expect(made.ok, JSON.stringify(made)).toBe(true)
    const there = await heads(origin)
    expect(there).toContain(`${approved}\trefs/heads/${BRANCH}`)
    expect(there).not.toContain(later)
    expect(there).not.toContain("private-tag")
  })

  test("a remote the person has under QualityLayer's own name gets nothing", async () => {
    const other = await bare("other.git")
    await git("remote", "add", "qualitylayer", other)
    const made = await createPullRequest(ctx, task, await given())
    expect(made.ok, JSON.stringify(made)).toBe(true)
    expect(await heads(origin)).toContain(BRANCH)
    expect(await heads(other)).toBe("")
  })

  test("sends nothing from another branch than the choice named, at the same commit", async () => {
    const choice = { ...(await given()), branch: BRANCH }
    task.branch = undefined
    await git("switch", "--quiet", "-c", "other-team")
    const made = await createPullRequest(ctx, task, choice)
    if (made.ok) throw new Error("opened")
    expect(made.error.message).toContain(
      "The checkout is on other-team; your approval named ql/feature",
    )
    expect(await heads(origin)).not.toContain("other-team")
  })

  test("sends nothing once a push would go somewhere else, and says where", async () => {
    const choice = await given()
    const other = await bare("other.git")
    await git("remote", "set-url", "--push", "origin", other)
    const made = await createPullRequest(ctx, task, choice)
    if (made.ok) throw new Error("opened")
    expect(made.error.message).toContain(`It goes to ${other} now.`)
    expect(await heads(other)).toBe("")
    expect(await heads(origin)).not.toContain(BRANCH)
  })
})

describe("Push the fix", () => {
  let fixed = ""
  beforeEach(async () => {
    await git("push", "--quiet", "--no-follow-tags", "-u", "origin", BRANCH)
    fixed = await commit("feature.txt", "fixed\n", "fix: read it once")
    gh.pull({ head: approved, branch: BRANCH, checks: [{ name: "CI", conclusion: "FAILURE" }] })
    // The task opened this request itself.
    await mkdir(task.runtimeDir, { recursive: true })
    await pullRequestOf(ctx, task, true)
  })

  const card = async () => (await pullRequestLife(ctx, task))?.fix

  test("names its commits and where they go, and sends exactly those", async () => {
    const fix = await card()
    expect(fix).toMatchObject({
      head: fixed,
      commits: [{ sha: fixed, subject: "fix: read it once" }],
      places: [origin],
    })
    const pushed = await pushFix(ctx, task, fix ?? {})
    expect(pushed.ok, JSON.stringify(pushed)).toBe(true)
    const there = await heads(origin)
    expect(there).toContain(`${fixed}\trefs/heads/${BRANCH}`)
    expect(there).not.toContain("private-tag")
    expect(await card()).toBeUndefined()
  })

  test("names every commit the push sends when the branch follows another one here", async () => {
    await git("branch", "local-work")
    await git("branch", "--set-upstream-to=local-work", BRANCH)
    const last = await commit("feature.txt", "fixed twice\n", "fix: once more")
    expect((await card())?.commits.map(({ sha }) => sha)).toEqual([last, fixed])
  })

  test("sends nothing when another commit came in since, and the card then names both", async () => {
    const fix = await card()
    const theirs = await commit("notes.txt", "theirs\n", "other task")
    const pushed = await pushFix(ctx, task, fix ?? {})
    if (pushed.ok) throw new Error("pushed")
    expect(pushed.error.message).toContain("moved since this card was read. Nothing was pushed")
    expect(await heads(origin)).toContain(`${approved}\trefs/heads/${BRANCH}`)
    const now = await card()
    expect(now?.commits.map(({ sha }) => sha)).toEqual([theirs, fixed])
    expect((await pushFix(ctx, task, now ?? {})).ok).toBe(true)
  })

  test("sends nothing from another branch than the pull request's, at the same commit", async () => {
    const fix = await card()
    task.branch = undefined
    await git("switch", "--quiet", "-c", "other-team")
    const pushed = await pushFix(ctx, task, fix ?? {})
    if (pushed.ok) throw new Error("pushed")
    expect(pushed.error.message).toContain(
      `The pull request comes from ${BRANCH}. Nothing was pushed`,
    )
    expect(await heads(origin)).not.toContain("other-team")
  })

  test("sends nothing when it would go somewhere else since", async () => {
    const fix = await card()
    const other = await bare("other.git")
    await git("remote", "set-url", "--push", "origin", other)
    const pushed = await pushFix(ctx, task, fix ?? {})
    if (pushed.ok) throw new Error("pushed")
    expect(pushed.error.message).toContain(`Nothing was pushed. It goes to ${other} now.`)
    expect(await heads(other)).toBe("")
    expect((await card())?.places).toEqual([other])
    expect(await sha("HEAD")).toBe(fixed)
  })
})
