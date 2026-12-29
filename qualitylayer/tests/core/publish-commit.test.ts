// The commit and the push of the Create pull request sheet: exactly the approved files, under the
// person's own hooks, signing and author, and the checkout as it was whenever something says no. Real
// git with a bare remote in temporary repositories; no network.

import { describe, expect, test } from "bun:test"
import { chmod, mkdir, rm, utimes } from "node:fs/promises"
import { join } from "node:path"
import { restartBuildRecord } from "../../src/core/git/build-start.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { changeProblem } from "../../src/core/ship/commit-ready.ts"
import {
  approveChange,
  landingState,
  landingView,
  recordApproval,
} from "../../src/core/ship/landing.ts"
import { publishStep } from "../../src/core/ship/publish.ts"
import { publishFacts } from "../../src/core/ship/publish-facts.ts"
import { ctx, git, repo, sha, task } from "../helpers/landingRepo.ts"
import {
  approved,
  at,
  facts,
  hook,
  publishRepo,
  read,
  start,
  status,
  stopped,
  take,
  write,
} from "../helpers/publishRepo.ts"

publishRepo()

describe("what the sheet shows", () => {
  test("the files the click commits, the ones it leaves, and a message from the Plan", async () => {
    const paper = join(task.dir, "01-plan.md")
    const before = (await Bun.file(paper).text()).trimEnd()
    const summary = (text: string) => Bun.write(paper, `${before}\n\n## Summary\n\n${text}\n`)
    await summary(
      "`mean()` returns the average of a list, and `add()` adds.\n\n**Size:** one slice",
    )
    await approved()
    await write("notes.txt", "mine\n")
    const shown = await facts()
    expect(shown.files).toEqual([
      { path: "calc.py", status: "changed" },
      { path: "mean.py", status: "added" },
      { path: "old.py", status: "deleted" },
    ])
    expect(shown.others).toContain("notes.txt")
    expect(shown.others.filter((path) => path.startsWith("docs/plans/"))).toHaveLength(1)
    expect(shown).toMatchObject({
      how: "copy",
      branch: "ql/feature",
      base: "main",
      newBranch: false,
      message: "Add mean and fix add\n\n`mean()` returns the average of a list, and `add()` adds.",
    })
    // A Summary that is a list stays one, wrapped point by point.
    await summary(
      "- `mean()` returns the average of a list of numbers, also of an empty one.\n- `add()` adds.",
    )
    expect((await facts()).message.split("\n").slice(2)).toEqual([
      "- `mean()` returns the average of a list of numbers, also of an empty",
      "  one.",
      "- `add()` adds.",
    ])
  })
})

test("answers the App's server kept from before the click never pass a commit off as refused", async () => {
  await approved()
  const kept = new Map<string, ReturnType<typeof ctx.git.run>>()
  const run: typeof ctx.git.run = (cwd, args, options) => {
    if (options?.fresh) return ctx.git.run(cwd, args, options)
    const key = args.join("\0")
    const answer = kept.get(key) ?? ctx.git.run(cwd, args, options)
    kept.set(key, answer)
    return answer
  }
  const served = { ...ctx, git: { ...ctx.git, run } }
  await landingView(served, task)
  await served.git.run(repo.repo, ["rev-parse", "HEAD"])
  const shown = await publishFacts(served, task)
  if (!shown.ok) throw new Error(shown.error.message)
  const { revision, message, to } = shown.data
  const made = await publishStep(served, task, "commit", { revision, message, to })
  expect(made).toMatchObject({ ok: true, data: { done: true, commit: await sha("HEAD") } })
})

describe("the commit", () => {
  test("holds exactly the approved files; other changes and what is staged stay as they are", async () => {
    // The build moved to this checkout, where an older edit and another request's staged files lay.
    await write("mine/old.txt", "before the task\n")
    const created = Date.now() + 10
    await Bun.sleep(20)
    await write("mine/staged.txt", "another request's\n")
    await write("calc.py", "another request's\n")
    await git("add", "mine/staged.txt", "calc.py")
    await mkdir(task.runtimeDir, { recursive: true })
    task.created = created
    const others = await restartBuildRecord(ctx, task, start)
    expect(others.sort()).toEqual(["calc.py", "mine/old.txt", "mine/staged.txt"])
    await write("mine/new.txt", "the task's\n")
    const session = { repo: { id: task.repoId, root: repo.repo }, key: "own", task: task.slug }
    await recordEdits(ctx, { ...session, cwd: repo.repo, paths: ["calc.py"] })
    await recordApproval(ctx, task, "main")
    // What lay there stays out unless a session of the task wrote it; what may be another's is said.
    const { files, unsure } = await facts()
    expect(files.map(({ path }) => path)).toEqual(["calc.py", "mine/new.txt"])
    expect(unsure).toEqual(["calc.py", "mine/new.txt"])
    await git("reset", "--quiet", "--hard")
    await rm(at("mine"), { recursive: true })
    await approved()
    await write("notes.txt", "unstaged\n")
    await write("staged.txt", "staged\n")
    await git("add", "staged.txt")
    const made = await take("commit", { message: "My words\n\n# kept" })
    if (!made.done || !("subject" in made)) throw new Error("not committed")
    expect(made).toMatchObject({ subject: "My words", branch: "ql/feature" })
    expect((await git("show", "--name-status", "--format=", "HEAD")).split("\n").sort()).toEqual([
      "A\tmean.py",
      "D\told.py",
      "M\tcalc.py",
    ])
    expect(await git("log", "-1", "--format=%B")).toContain("# kept")
    expect((await status()).split("\n").map((l) => l.trim())).toEqual([
      "M notes.txt",
      "A  staged.txt",
    ])
    expect(await landingView(ctx, task)).toMatchObject({ approvedHead: made.commit, since: [] })
    // Again: nothing is committed twice.
    expect(await take("commit")).toMatchObject({ done: true, commit: made.commit })
    expect(await git("rev-list", "--count", `${start}..HEAD`)).toBe("1")
  })

  test("takes an edit of the same size made in the second the index was last written", async () => {
    // Every time git compares is the same, as it is when an agent edits right after a commit.
    await git("config", "core.trustctime", "false")
    await git("switch", "--quiet", "-c", "ql/feature")
    const second = 1_700_000_000
    await utimes(at("calc.py"), second, second)
    await git("add", "calc.py")
    await write("calc.py", "times\n")
    await utimes(at("calc.py"), second, second)
    await utimes(at(".git/index"), second, second)
    await recordApproval(ctx, task, "ql/feature")
    expect(await take("commit")).toMatchObject({ done: true, branch: "ql/feature" })
    expect((await repo.git(["show", "HEAD:calc.py"])).trim()).toBe("times")
  })

  test("a refusing pre-commit hook leaves everything as it was, with its words", async () => {
    await approved()
    await write("staged.txt", "staged\n")
    await git("add", "staged.txt")
    await hook("pre-commit", "echo 'lint: calc.py has 1 problem' >&2\nexit 1")
    const before = await status()
    const result = await stopped("commit")
    expect(result.why).toBe("The pre-commit hook stopped the commit")
    expect(result.output).toContain("lint: calc.py has 1 problem")
    expect(result.state).toContain("Nothing was committed or pushed")
    expect(await sha("HEAD")).toBe(start)
    expect(await status()).toBe(before)
    // Fixed outside: the same click goes through.
    await Bun.file(at(".git/hooks/pre-commit")).delete()
    expect((await take("commit")).done).toBe(true)
  })

  test("a hook that rewrites an approved file and refuses has it put back", async () => {
    await approved()
    await hook("pre-commit", "echo formatted > calc.py\necho other > theirs.txt\nexit 1")
    const result = await stopped("commit")
    expect(await read("calc.py")).toBe("plus\n")
    expect(result.state).toContain("theirs.txt")
  })

  test("a file the person saves while a refusing hook runs is kept, and the answer says where", async () => {
    await approved()
    await hook("pre-commit", "touch .git/ran\nwhile [ ! -f .git/go ]; do sleep 0.05; done\nexit 1")
    const clicked = stopped("commit")
    while (!(await Bun.file(at(".git/ran")).exists())) await Bun.sleep(20)
    await write("calc.py", "plus and what I just wrote\n")
    await write(".git/go", "")
    const { state } = await clicked
    expect(await read("calc.py")).toBe("plus\n")
    const folder = /calc\.py changed during the commit: that version is kept in (\S+)\./.exec(
      state,
    )?.[1]
    expect(await Bun.file(join(folder ?? "", "calc.py")).text()).toBe(
      "plus and what I just wrote\n",
    )
  })

  test("a hook that stages its own version of an approved file: no such commit stays", async () => {
    await approved()
    await hook("pre-commit", "echo formatted > calc.py\ngit add calc.py")
    const result = await stopped("commit")
    expect(result.why).toContain("A hook changed calc.py")
    expect(await sha("HEAD")).toBe(start)
    expect(await read("calc.py")).toBe("plus\n")
    expect((await landingState(ctx, task))?.uncommitted?.files).toHaveLength(3)
  })

  test("a commit-msg hook may rewrite the message", async () => {
    await approved()
    await hook("commit-msg", 'printf "ABC-1: %s\\n" "$(cat "$1")" > "$1"')
    expect(await take("commit", { message: "Add mean" })).toMatchObject({
      done: true,
      subject: "ABC-1: Add mean",
    })
  })

  test("signing that fails commits nothing and says so", async () => {
    await approved()
    await git("config", "commit.gpgsign", "true")
    await git("config", "gpg.program", "/usr/bin/false")
    const result = await stopped("commit")
    expect(result.why).toBe("Git could not sign the commit")
    expect(result.output).toContain("sign")
    expect(await sha("HEAD")).toBe(start)
  })

  test("files changed after the approval go out only as the person saw and approved them", async () => {
    await approved()
    const opened = await facts()
    await write("calc.py", "times\n")
    const seen = (await facts()).blocked
    expect(seen).toMatchObject({ why: "calc.py changed after your approval." })
    if (!seen?.since) throw new Error("no way on")
    expect((await landingView(ctx, task))?.uncommitted?.now).toBe(seen.since.head)
    /** Every way out of the sheet, with what it showed when it was opened. */
    const refused = async () => {
      for (const step of ["commit", "push", "create"] as const) {
        const { revision, to } = opened
        const words = { message: "Add mean", title: "Add mean", body: "It adds.", base: "main" }
        const result = await publishStep(ctx, task, step, { revision, to, ...words })
        expect(result.ok && result.data.done).toBe(false)
      }
      expect(await sha("HEAD")).toBe(start)
      expect(await git("ls-remote", "--heads", "origin")).not.toContain("ql/feature")
    }
    await refused()
    // Between the look at it and the click: a changed, a new and a deleted file, and a file's mode.
    for (const change of [
      () => write("calc.py", "again\n"),
      () => Bun.file(at("mean.py")).delete(),
      () => write("old.py", "back\n"),
      () => chmod(at("calc.py"), 0o755),
    ]) {
      const { head = "", scope = "" } = (await facts()).blocked?.since ?? {}
      await change()
      const late = await approveChange(ctx, task, head, scope)
      expect(late.ok ? "" : late.error.message).toContain("The files changed again")
      expect((await facts()).blocked?.since?.head).not.toBe(head)
      await refused()
    }
    const now = (await facts()).blocked?.since
    if (!now) throw new Error("no way on")
    expect((await approveChange(ctx, task, now.head, seen.since.scope)).ok).toBe(true)
    // The same words once more approve nothing else, and the sheet from before still commits nothing.
    await refused()
    expect((await approveChange(ctx, task, now.head, now.scope)).ok).toBe(false)
    expect((await facts()).blocked).toBeUndefined()
    expect((await take("commit")).done).toBe(true)
    expect(await git("show", "HEAD:calc.py")).toBe("again")
  })

  test("a sheet opened before the approval moved commits nothing", async () => {
    await approved()
    expect((await stopped("commit", { revision: "f".repeat(64) })).review).toBe(true)
    expect(await sha("HEAD")).toBe(start)
  })

  test("what is under way in Git is finished there first", async () => {
    const input = { head: start, open: {}, message: "Add mean", on: "main", newBranch: null }
    expect(await changeProblem(ctx, repo.repo, input)).toBeNull()
    for (const [mark, what] of [
      ["MERGE_HEAD", "merge"],
      ["CHERRY_PICK_HEAD", "cherry-pick"],
      ["REVERT_HEAD", "revert"],
      ["rebase-merge", "rebase"],
      ["rebase-apply", "rebase"],
    ]) {
      const file = at(`.git/${mark}`)
      await Bun.write(file, `${start}\n`)
      const problem = await changeProblem(ctx, repo.repo, input)
      expect(problem?.why).toContain(`A ${what} is under way in this checkout`)
      await Bun.file(file).delete()
    }
  })

  test("a checkout that went to another branch meanwhile is said, with the commit's name", async () => {
    await approved()
    await hook("post-commit", "unset GIT_INDEX_FILE\ngit switch --quiet -c elsewhere")
    const result = await stopped("commit")
    expect(result.why).toBe("The checkout went to elsewhere while your commit was being made")
    expect(result.state).toContain(`Your commit is ${(await sha("ql/feature")).slice(0, 7)}`)
  })
})

describe("starting on the base branch", () => {
  test("creates the named branch first and never touches the base", async () => {
    await approved("main")
    expect(await facts()).toMatchObject({ newBranch: true, branch: "ql/landing", base: "main" })
    expect(await take("commit", { branch: "ql/mine" })).toMatchObject({ branch: "ql/mine" })
    expect(await git("branch", "--show-current")).toBe("ql/mine")
    expect(await sha("main")).toBe(start)
    expect(await landingView(ctx, task)).toMatchObject({ branch: "ql/mine", since: [] })
    expect(await take("push")).toMatchObject({ done: true, branch: "ql/mine" })
    expect(await git("ls-remote", "origin", "refs/heads/main")).toContain(start)
  })

  test("goes back to it, the new branch gone, when a hook refuses", async () => {
    await approved("main")
    await hook("pre-commit", "exit 1")
    expect((await stopped("commit")).state).toContain("as they were")
    expect(await git("branch", "--show-current")).toBe("main")
    expect(await git("branch", "--list", "ql/*")).toBe("")
  })

  test("refuses the base itself, a taken name and one Git does not take", async () => {
    await approved("main")
    await git("branch", "taken")
    for (const [branch, words] of [
      ["main", "cannot be committed to main"],
      ["taken", "already exists"],
      ["no good", "not a name"],
    ])
      await expect(take("commit", { branch })).rejects.toThrow(words)
    expect(await sha("main")).toBe(start)
  })
})

describe("the push", () => {
  test("of a change nobody committed sends nothing", async () => {
    await approved()
    expect((await stopped("push")).why).toBe("The change is not committed yet")
    expect(await git("ls-remote", "--heads", "origin")).not.toContain("ql/feature")
  })

  test("that fails keeps the one commit, and trying again only pushes", async () => {
    await approved()
    await hook("pre-push", "echo 'no pushes today' >&2\nexit 1")
    await take("commit")
    const failed = await stopped("push")
    expect(failed.output).toContain("no pushes today")
    expect(failed.state).toContain("nothing is committed twice")
    await Bun.file(at(".git/hooks/pre-push")).delete()
    expect(await take("commit")).toMatchObject({ done: true })
    expect(await take("push")).toMatchObject({ done: true, branch: "ql/feature" })
    expect(await git("rev-list", "--count", `${start}..HEAD`)).toBe("1")
    expect(await git("ls-remote", "origin", "refs/heads/ql/feature")).toContain(await sha("HEAD"))
  })
})
