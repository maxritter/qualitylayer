// The last step of the Create pull request sheet: the pull request is opened only for the commit that was
// shown, and one that GitHub made is never made twice. Real git with a bare remote that stands in for
// GitHub; `gh` answers in the test's own process.

import { afterEach, describe, expect, test } from "bun:test"
import { chmod } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { writeComments } from "../../src/core/gate/comment-types.ts"
import { FINAL, type GateFile, writeGate } from "../../src/core/gate/gate-types.ts"
import { shipStatePath } from "../../src/core/ship/closing-record.ts"
import { publishFacts } from "../../src/core/ship/publish-facts.ts"
import { finishedClosing } from "../../src/core/ship/publish-gate.ts"
import { pullRequestOf } from "../../src/core/ship/pull-request.ts"
import { realCtx } from "../../src/ctx.ts"
import { FAKE_PULL_URL, installFakeGh } from "../helpers/fakeGh.ts"
import { ctx, git, repo, sha, task } from "../helpers/landingRepo.ts"
import { approved, bare, publishRepo, sheet, step } from "../helpers/publishRepo.ts"

publishRepo()

let restoreSpawn: (() => void) | undefined
afterEach(() => {
  restoreSpawn?.()
  restoreSpawn = undefined
})

/** A GitHub origin that a local folder answers for, and a `gh` that keeps its calls. */
async function onGitHub() {
  const remote = await bare("github.git")
  const ssh = join(repo.root, "ssh.sh")
  await Bun.write(ssh, `#!/bin/sh\nfor last; do :; done\nexec \${last%% *} "${remote}"\n`)
  await chmod(ssh, 0o755)
  await git("push", "--quiet", remote, "main")
  await git("config", "core.sshCommand", ssh)
  await git("remote", "set-url", "origin", "git@github.com:acme/web.git")
  const gh = installFakeGh(repo.root)
  restoreSpawn = gh.inProcess()
  const env = { ...repo.env, PATH: `${gh.bin}${delimiter}${repo.env.PATH}` }
  return { remote, gh, on: realCtx({ env, cwd: repo.repo }) }
}
const request = { title: "Add mean", body: "Adds mean().", base: "main" }

/** Another commit on the branch, put there from another checkout. */
async function pushedByOthers(remote: string): Promise<string> {
  const theirs = await git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "theirs")
  await git("push", "--quiet", remote, `${theirs}:refs/heads/ql/feature`)
  return theirs
}

test("a pull request is not opened when the branch there moved on, or is gone, and the click pushes again", async () => {
  const { remote, gh, on } = await onGitHub()
  await approved()
  for (const name of ["commit", "push"] as const)
    expect(await step(name, await sheet(on), on)).toMatchObject({ done: true })
  const mine = await sha("HEAD")
  const theirs = await pushedByOthers(remote)
  const click = async () => ({ ...(await sheet(on)), ...request })
  const refused = await step("create", await click(), on)
  expect("why" in refused ? refused.why : "").toContain(
    `ql/feature on github.com/acme/web is at another commit (${theirs.slice(0, 7)})`,
  )
  await git("push", "--quiet", remote, ":refs/heads/ql/feature")
  const gone = await step("create", await click(), on)
  expect("why" in gone ? gone.why : "").toContain("is not on github.com/acme/web any more")
  expect(gh.calls().some(([, what]) => what === "create")).toBe(false)
  const again = await publishFacts(on, task)
  expect(again.ok && again.data.pushed).toBe(false)

  expect(await step("push", await sheet(on), on)).toMatchObject({ done: true })
  gh.pull({ head: mine, branch: "ql/feature" })
  expect(await step("create", await click(), on)).toMatchObject({
    done: true,
    url: FAKE_PULL_URL,
  })
})

test("a pull request that shows another commit than the approved one is not called done", async () => {
  const { gh, on } = await onGitHub()
  await approved()
  for (const name of ["commit", "push"] as const) await step(name, await sheet(on), on)
  gh.pull({ head: "e".repeat(40), branch: "ql/feature" })
  const made = await step("create", { ...(await sheet(on)), ...request }, on)
  expect(made).toMatchObject({ done: false })
  expect("why" in made ? made.why : "").toContain("shows another commit (eeeeeee)")
  expect("state" in made ? made.state : "").toContain(FAKE_PULL_URL)
})

test("nor one with a commit on top of the approved one", async () => {
  const { gh, on } = await onGitHub()
  await approved()
  for (const name of ["commit", "push"] as const) await step(name, await sheet(on), on)
  const more = await git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "theirs")
  gh.pull({ head: more, branch: "ql/feature" })
  const made = await step("create", { ...(await sheet(on)), ...request }, on)
  expect("why" in made ? made.why : "").toContain(`shows another commit (${more.slice(0, 7)})`)
})

test("nothing is pushed while Git cannot tell whether the branch holds the approved commit", async () => {
  await approved()
  await step("commit", await sheet())
  const run: typeof ctx.git.run = async (cwd, args, options) =>
    args[0] === "merge-base"
      ? { code: 128, stdout: "", stderr: "fatal: bad object" }
      : ctx.git.run(cwd, args, options)
  const unsure = { ...ctx, git: { ...ctx.git, run } }
  const result = await step("push", await sheet(), unsure)
  expect("why" in result ? result.why : "").toContain("Git could not tell whether ql/feature")
  expect(await git("ls-remote", "--heads", "origin")).not.toContain("ql/feature")
})

test("the closing mark stays until the final approval is applied", async () => {
  const mark = join(task.runtimeDir, "closing-pending")
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(mark, "review\n")
  await ctx.fs.writeFile(shipStatePath(task), "{}")
  const gate: GateFile = { id: "review", target: FINAL, opened: 1, decision: "approved" }
  await writeGate(ctx, task, gate)
  expect(await finishedClosing(ctx, task)).toBe(false)
  expect(await ctx.fs.exists(mark)).toBe(true)
  await writeGate(ctx, task, { ...gate, settled: true })
  expect(await finishedClosing(ctx, task)).toBe(true)
  expect(await ctx.fs.exists(mark)).toBe(false)
})

describe("a pull request that GitHub made", () => {
  /** A branch that is pushed, and the sheet's last step on it. */
  async function pushed() {
    const { gh, on } = await onGitHub()
    await approved()
    for (const name of ["commit", "push"] as const) await step(name, await sheet(on), on)
    gh.pull({ head: await sha("HEAD"), branch: "ql/feature" })
    const create = async (more = {}) =>
      step("create", { ...(await sheet(on)), ...request, ...more }, on)
    const creates = () => gh.calls().filter(([, what]) => what === "create").length
    return { gh, on, create, creates }
  }

  test("but cannot show yet is created with its link, read again later, and never made twice", async () => {
    const { gh, on, create, creates } = await pushed()
    gh.odd({ hidden: true })
    const made = { done: true, url: FAKE_PULL_URL, number: 412 }
    expect(await create()).toMatchObject(made)
    // Another press, also from an older sheet that names another target.
    expect(await create({ base: "release" })).toMatchObject({ ...made, existing: true })
    expect(creates()).toBe(1)
    gh.odd()
    const page = await pullRequestOf(on, task, true)
    expect(page).toMatchObject({ url: FAKE_PULL_URL, checks: "no checks" })
  })

  test("without saying where is created too, and gets its link once GitHub shows it", async () => {
    const { gh, create, creates } = await pushed()
    gh.odd({ hidden: true, create: "silent" })
    expect(await create()).toMatchObject({ done: true, url: null, number: null })
    expect(await create({ base: "release" })).toMatchObject({ done: true, url: null })
    gh.odd()
    expect(await create()).toMatchObject({ done: true, url: FAKE_PULL_URL, existing: true })
    expect(creates()).toBe(1)
  })

  test("is a draft only when the sheet says so", async () => {
    const { gh, create } = await pushed()
    const asked = () => gh.calls().findLast(([, what]) => what === "create")
    await create()
    expect(asked()).not.toContain("--draft")
    gh.pull({ head: await sha("HEAD"), branch: "ql/feature", state: "CLOSED" })
    await create({ draft: true })
    expect(asked()).toContain("--draft")
  })

  test("before asking the reviewers failed is created, with what is missing", async () => {
    const { gh, create, creates } = await pushed()
    gh.odd({ create: "reviewers-fail", why: "GraphQL: ada cannot review this" })
    expect(await create({ reviewers: ["ada"] })).toEqual({
      done: true,
      url: FAKE_PULL_URL,
      number: 412,
      note: "Not everything was set on it: GraphQL: ada cannot review this",
    })
    expect(creates()).toBe(1)
  })

  test("and someone closed since makes way for a new one", async () => {
    const { gh, create, creates } = await pushed()
    await create()
    gh.pull({ head: await sha("HEAD"), branch: "ql/feature", state: "CLOSED" })
    await create()
    expect(creates()).toBe(2)
  })
})

test("a pull request gets the notes left open only when it shows the approved commit", async () => {
  const { gh, on } = await onGitHub()
  await approved()
  for (const name of ["commit", "push"] as const) await step(name, await sheet(on), on)
  const anchor = { file: "calc.py", side: "new" as const, line: 1 }
  const note = { id: "n", doc: "final", quote: "", remark: "Rename it later", created: 1, anchor }
  await writeComments(on, task, [{ ...note, ask: "change" }])
  const posted = () => gh.calls().filter((call) => call.includes("POST")).length
  gh.pull({ head: "e".repeat(40), branch: "ql/feature" })
  await step("create", { ...(await sheet(on)), ...request }, on)
  expect(posted()).toBe(0)
  gh.pull({ head: await sha("HEAD"), branch: "ql/feature" })
  await pullRequestOf(on, task, true)
  expect(posted()).toBeGreaterThan(0)
})
