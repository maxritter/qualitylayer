// The Create pull request sheet's click is bound to what it was given for, also when a repository
// moves while a step runs: the branch, the files, their modes and names, the place, and what the
// remote holds. Real git with bare remotes in temporary repositories. The pull request itself is in
// publish-request.test.ts.

import { describe, expect, test } from "bun:test"
import { symlink, unlink } from "node:fs/promises"
import { join } from "node:path"
import { approveChange, landingView, recordApproval } from "../../src/core/ship/landing.ts"
import { diffFromApproved } from "../../src/core/ship/landing-diff.ts"
import type { Ctx } from "../../src/ctx.ts"
import { ctx, git, repo, sha, task } from "../helpers/landingRepo.ts"
import {
  approved,
  at,
  bare,
  facts,
  hook,
  plan,
  publishRepo,
  read,
  sheet,
  start,
  status,
  step,
  stopped,
  take,
  write,
} from "../helpers/publishRepo.ts"

publishRepo()

const heads = (remote: string) => git("ls-remote", "--heads", remote)

/** `ctx` with something done right after the first git call that `when` names has answered. */
function after(when: (args: string[]) => boolean, act: () => Promise<unknown>): Ctx {
  let done = false
  const run: Ctx["git"]["run"] = async (cwd, args, options) => {
    const answer = await ctx.git.run(cwd, args, options)
    if (!done && when(args)) {
      done = true
      await act()
    }
    return answer
  }
  return { ...ctx, git: { ...ctx.git, run } }
}

describe("the place", () => {
  test("changed while the push is prepared: it goes nowhere until it is shown", async () => {
    const [one, two] = [await bare("one.git"), await bare("two.git")]
    await approved()
    await git("config", `url.${one}.insteadOf`, "mirror:repo")
    await git("remote", "set-url", "origin", "mirror:repo")
    await take("commit")
    const input = await sheet()
    const moving = after(
      (args) => args[0] === "merge-base" && args.includes("--is-ancestor"),
      () => git("remote", "set-url", "--push", "origin", two),
    )
    const result = await step("push", input, moving)
    expect(result).toMatchObject({ done: false })
    expect("state" in result ? result.state : "").toContain(`It goes to ${two} now`)
    expect([await heads(one), await heads(two)]).toEqual(["", ""])
  })

  test("is the address that was shown, which no other setting rewrites again", async () => {
    const [one, two] = [await bare("one.git"), await bare("two.git")]
    await approved()
    await git("config", `url.${one}.insteadOf`, "mirror:repo")
    await git("config", `url.${two}.insteadOf`, one)
    await git("remote", "set-url", "origin", "mirror:repo")
    expect((await facts()).pushTo).toEqual([one])
    await take("commit")
    expect(await take("push")).toMatchObject({ done: true })
    // The wrapper's rewrite of a plain path would answer for the other one, so each is read as a folder.
    expect(await git("--git-dir", one, "for-each-ref")).toContain(await sha("HEAD"))
    expect(await git("--git-dir", two, "for-each-ref")).toBe("")
    expect(await git("rev-parse", "ql/feature@{upstream}")).toBe(await sha("HEAD"))
    expect((await facts()).pushed).toBe(true)
  })
})

describe("the branch", () => {
  test("switched since the sheet was opened, at the same commit: nothing is committed", async () => {
    await approved("main")
    const input = await sheet()
    expect(input.branch).toBe("ql/landing")
    await git("switch", "--quiet", "-c", "other-team")
    expect(await step("commit", input)).toMatchObject({ done: false, review: true })
    expect(await sha("other-team")).toBe(start)
    // Shown again, it names the branch it goes to.
    expect(await facts()).toMatchObject({ branch: "other-team", newBranch: false })
  })

  test("switched just before the commit is made: nothing is committed either", async () => {
    await approved("main")
    const input = await sheet()
    const moving = after(
      (args) => args[0] === "check-ref-format",
      () => git("switch", "--quiet", "-c", "other-team"),
    )
    const result = await step("commit", input, moving)
    expect("why" in result ? result.why : "").toContain("The checkout went to other-team")
    expect(await sha("HEAD")).toBe(start)
    expect(await git("branch", "--list", "ql/*")).toBe("")
  })

  test("a commit that ended on another branch than the sheet named is not pushed", async () => {
    await approved()
    const input = await sheet()
    const made = await take("commit")
    if (!made.done || !("commit" in made)) throw new Error("not committed")
    const click = { ...input, commit: made.commit, branch: "ql/asked" }
    expect(await step("push", click)).toMatchObject({ done: false, review: true })
    expect(await heads("origin")).not.toContain("ql/")
  })
})

test("a file saved while its approval is written is not approved", async () => {
  await approved()
  await write("calc.py", "second, seen\n")
  const waiting = await landingView(ctx, task)
  const seen = waiting?.uncommitted?.now ?? ""
  const saving = after(
    (args) => args[0] === "hash-object",
    () => write("calc.py", "third, unseen\n"),
  )
  const agreed = await approveChange(saving, task, seen, waiting?.scope)
  // Approved is what was seen; the file on disk is another one now, and the sheet says so.
  expect(agreed.ok).toBe(true)
  expect((await stopped("commit")).why).toContain("calc.py changed after you approved")
  expect(await sha("HEAD")).toBe(start)
})

describe("where the disk keeps no modes", () => {
  test("a hook that makes a file executable in the commit is refused", async () => {
    await git("config", "core.fileMode", "false")
    await approved()
    await hook("pre-commit", "git update-index --chmod=+x calc.py")
    expect((await stopped("commit")).why).toContain("A hook changed calc.py")
    expect(await sha("HEAD")).toBe(start)
  })

  test("the bit staged after the approval is a change to look at, and stays staged", async () => {
    await git("config", "core.fileMode", "false")
    await approved()
    await git("add", "calc.py")
    await git("update-index", "--chmod=+x", "calc.py")
    expect((await stopped("commit")).why).toContain("calc.py changed after you approved")
    expect(await git("ls-files", "--stage", "calc.py")).toStartWith("100755")
    const waiting = await landingView(ctx, task)
    await approveChange(ctx, task, waiting?.uncommitted?.now ?? "", waiting?.scope)
    expect(await take("commit")).toMatchObject({ done: true })
    expect(await git("ls-tree", "HEAD", "calc.py")).toStartWith("100755")
    expect(await status()).toBe("")
  })
})

describe("a rename that only changes case", () => {
  test("is one file in the commit, under its new name", async () => {
    await plan(["calc.py", "Calc.py"])
    await git("switch", "--quiet", "-c", "ql/feature")
    await git("mv", "calc.py", "Calc.py")
    await recordApproval(ctx, task, "ql/feature")
    expect((await facts()).files).toEqual([
      { path: "calc.py", status: "deleted" },
      { path: "Calc.py", status: "added" },
    ])
    expect(await take("commit")).toMatchObject({ done: true })
    expect(
      (await git("ls-tree", "--name-only", "HEAD")).toLowerCase().split("calc.py"),
    ).toHaveLength(2)
    expect(await git("ls-tree", "--name-only", "HEAD")).toContain("Calc.py")
    expect(await status()).toBe("")
  })

  test("that would publish both names is refused, with everything as it was", async () => {
    // Where case counts these are two files, and nothing is wrong.
    if ((await git("config", "core.ignoreCase").catch(() => "false")) !== "true") return
    await plan(["Calc.py"])
    await git("switch", "--quiet", "-c", "ql/feature")
    await git("mv", "calc.py", "Calc.py")
    await recordApproval(ctx, task, "ql/feature")
    const before = await status()
    expect((await stopped("commit")).why).toContain("are one file on this disk")
    expect(await sha("HEAD")).toBe(start)
    expect(await status()).toBe(before)
  })
})

test("a commit a hook makes after ours stays on the branch, and nothing is pushed", async () => {
  await approved()
  await hook(
    "post-commit",
    '[ -e .git/once ] && exit 0\ntouch .git/once\ngit commit --quiet --allow-empty -m "another stamp"\ngit rev-parse HEAD > .git/stamp',
  )
  const result = await stopped("commit")
  expect(result.why).toContain("Another commit was made here")
  expect(await sha("HEAD")).toBe((await read(".git/stamp")).trim())
  expect(await status()).toBe("")
  // The way on: the approved files are in the commit before it, and only that one goes out.
  expect(await facts()).toMatchObject({ files: [] })
  expect(await take("push")).toMatchObject({ done: true, commit: await sha("HEAD^") })
  expect(await heads("origin")).not.toContain(await sha("HEAD"))
})

test("a commit a hook amends is left as the hook made it, and nothing is pushed", async () => {
  await approved()
  await hook(
    "post-commit",
    "[ -e .git/once ] && exit 0\ntouch .git/once\necho stamped > notes.txt\ngit add notes.txt\ngit commit --quiet --amend --no-edit\ngit rev-parse HEAD > .git/stamp",
  )
  expect((await stopped("commit")).state).toContain("Nothing was pushed")
  expect(await sha("HEAD")).toBe((await read(".git/stamp")).trim())
})

test("the review shows where a link pointed and where it points now", async () => {
  await plan(["ptr.py"])
  await git("switch", "--quiet", "-c", "ql/feature")
  await symlink("calc.py", at("ptr.py"))
  await recordApproval(ctx, task, "ql/feature")
  const open = JSON.parse(await Bun.file(join(task.runtimeDir, "landing.json")).text()).change.open
  await unlink(at("ptr.py"))
  await symlink("gone.txt", at("ptr.py"))
  const { files, patch } = await diffFromApproved(ctx, repo.repo, open, 9999)
  expect(files).toEqual([{ path: "ptr.py", added: 1, removed: 1 }])
  expect(patch).toContain("-calc.py")
  expect(patch).toContain("+gone.txt")
  // An approval that did not keep the old target still shows the new one.
  const lost = await diffFromApproved(
    ctx,
    repo.repo,
    { "ptr.py": `120000 ${"1".repeat(40)}` },
    9999,
  )
  expect(lost.patch).toContain("+gone.txt")
})
