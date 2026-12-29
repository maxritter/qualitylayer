// Only what the person saw and approved leaves this computer: the commit stands on the approved one,
// the push goes where the sheet said, and nothing of theirs in the checkout is lost on the way. Real git
// with bare remotes in temporary repositories; no network.

import { describe, expect, test } from "bun:test"
import { chmod, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { approveChange, landingView } from "../../src/core/ship/landing.ts"
import { diffFromApproved } from "../../src/core/ship/landing-diff.ts"
import { publishStep } from "../../src/core/ship/publish.ts"
import { requestPage } from "../../src/core/ship/publish-choices.ts"
import { commit, ctx, git, repo, sha, task } from "../helpers/landingRepo.ts"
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

/** Another session commits in the same checkout, only its own file. */
async function otherCommit(text = "theirs\n"): Promise<string> {
  await write("notes.txt", text)
  await git("add", "notes.txt")
  await git("commit", "--quiet", "-m", "other task", "--", "notes.txt")
  return sha("HEAD")
}

async function bare(name: string): Promise<string> {
  const path = join(repo.root, name)
  await mkdir(path, { recursive: true })
  await git("init", "--quiet", "--bare", path)
  return path
}

const branches = (remote: string) => git("ls-remote", "--heads", remote)

describe("a commit made after the approval", () => {
  test("stops the click, is named, and goes out only once the person approved it here", async () => {
    await approved()
    const sheet = await facts()
    const theirs = await otherCommit()
    const input = { revision: sheet.revision, message: sheet.message, to: sheet.to }
    const result = await publishStep(ctx, task, "commit", input)
    expect(result).toMatchObject({ ok: true, data: { done: false } })
    expect(await sha("HEAD")).toBe(theirs)
    expect(await read("calc.py")).toBe("plus\n")

    const { blocked } = await facts()
    expect(blocked?.why).toContain("1 commit was made here after you approved")
    expect(blocked?.since).toMatchObject({
      head: theirs,
      commits: [{ sha: theirs, subject: "other task" }],
    })
    expect((await stopped("push")).why).toBe("The change is not committed yet")

    const since = blocked?.since
    if (!since) throw new Error("no way on")
    expect((await approveChange(ctx, task, since.head, since.scope)).ok).toBe(true)
    const now = await facts()
    expect(now.blocked).toBeUndefined()
    expect(now.commits.map((c) => c.subject)).toEqual(["other task"])
    expect(await take("commit")).toMatchObject({ done: true })
    expect(await git("rev-parse", "HEAD^")).toBe(theirs)

    // Nothing waits for one made now: the request goes out without it, until it is approved too.
    const mine = await sha("HEAD")
    const third = await otherCommit("more\n")
    const { later, blocked: none } = await facts()
    expect(none).toBeUndefined()
    expect(later).toMatchObject({ head: third, commits: [{ sha: third, subject: "other task" }] })
    expect(await take("push")).toMatchObject({ done: true })
    expect(await branches("origin")).toContain(`${mine}\trefs/heads/ql/feature`)
    if (!later) throw new Error("not named")
    expect((await approveChange(ctx, task, later.head, later.scope)).ok).toBe(true)
    expect(await facts()).toMatchObject({ pushed: false, commits: [{ sha: third }, {}, {}] })
    expect((await facts()).later).toBeUndefined()
  })

  test("on the base counts the same, though it is no change of this task", async () => {
    await approved("main")
    const theirs = await otherCommit()
    // The Review page does not ask about other people's commits on the base.
    expect((await landingView(ctx, task))?.since).toEqual([])
    const { blocked } = await facts()
    expect(blocked?.since?.commits.map((c) => c.sha)).toEqual([theirs])
    expect((await stopped("commit")).why).toContain("made here after you approved")
    expect(await git("branch", "--list", "ql/*")).toBe("")
    const { head = "", scope = "" } = blocked?.since ?? {}
    expect((await approveChange(ctx, task, head, scope)).ok).toBe(true)
    expect(await take("commit")).toMatchObject({ done: true, branch: "ql/landing" })
    expect((await facts()).commits.map((c) => c.subject)).toEqual([
      "Add mean and fix add",
      "other task",
    ])
  })

  test("a branch taken back below the approved commit has a way on as well", async () => {
    await git("switch", "--quiet", "-c", "ql/feature")
    const first = await commit("mine.txt", "one\n", "one")
    await commit("mine.txt", "two\n", "two")
    await approved("ql/feature-2")
    await git("reset", "--quiet", "--soft", first)
    const { blocked } = await facts()
    expect(blocked?.why).toContain("no longer holds")
    const { head = "", scope = "" } = blocked?.since ?? {}
    expect(head).toBe(first)
    expect((await approveChange(ctx, task, head, scope)).ok).toBe(true)
    expect((await facts()).blocked).toBeUndefined()
  })

  test("made while the hooks run is never undone", async () => {
    await approved()
    // The hook's own git speaks to the person's index, as another session in this checkout does.
    await hook(
      "pre-commit",
      "unset GIT_INDEX_FILE\n[ -e .git/once ] && exit 0\ntouch .git/once\necho theirs > notes.txt\ngit commit --quiet -m 'other task' -- notes.txt",
    )
    const result = await stopped("commit")
    expect(result.why).toContain("Another commit was made here")
    expect(await git("log", "-1", "--format=%s")).toBe("other task")
    expect(await git("rev-parse", "HEAD^")).toBe(start)
    expect(await read("calc.py")).toBe("plus\n")
    expect((await facts()).blocked?.since?.commits).toHaveLength(1)
  })
})

test("a push from a sheet that showed neither this change nor its commit sends nothing", async () => {
  await approved()
  const made = await take("commit")
  if (!made.done || !("commit" in made)) throw new Error("not committed")
  const old = { revision: "f".repeat(64), commit: start }
  expect(await stopped("push", old)).toMatchObject({ review: true })
  expect(await branches("origin")).not.toContain("ql/feature")
  // The sheet whose own click made the commit goes on.
  expect(await take("push", { ...old, commit: made.commit })).toMatchObject({ done: true })
})

test("commits the base here has and the remote lacks are named before the click", async () => {
  const early = await commit("early.txt", "early\n", "not pushed")
  await approved("main")
  expect((await facts()).commits).toEqual([{ sha: early, subject: "not pushed" }])
})

describe("where the push goes", () => {
  test("is the push address, every one of them, not the one it fetches from", async () => {
    const [one, two] = [await bare("one.git"), await bare("two.git")]
    await approved()
    await git("remote", "set-url", "origin", "https://name:secret@github.com/company/fetch.git")
    expect((await facts()).pushTo).toEqual(["github.com/company/fetch"])
    await git("remote", "set-url", "--push", "origin", one)
    const shown = await facts()
    expect(shown.pushTo).toEqual([one])
    expect(shown).toMatchObject({ how: "copy" })
    expect(shown.why).toContain(`The push goes to ${one}, not to GitHub`)
    await git("remote", "set-url", "--add", "--push", "origin", two)
    expect((await facts()).pushTo).toEqual([one, two])
    await take("commit")
    await take("push")
    for (const remote of [one, two]) expect(await branches(remote)).toContain(await sha("HEAD"))
  })

  test("changed since the sheet was opened: nothing is committed or sent until it is shown again", async () => {
    const other = await bare("other.git")
    await approved()
    const sheet = await facts()
    await git("remote", "set-url", "origin", other)
    const result = await stopped("commit", { revision: sheet.revision, to: sheet.to })
    expect(result.why).toContain("The place this goes to changed")
    expect(result.state).toContain(other)
    expect(await sha("HEAD")).toBe(start)

    // Between the commit and the push of one click.
    const again = await facts()
    const made = await take("commit")
    if (!made.done || !("commit" in made)) throw new Error("not committed")
    await git("remote", "set-url", "--push", "origin", await bare("third.git"))
    const input = { revision: again.revision, commit: made.commit, to: again.to }
    expect((await stopped("push", input)).state).toContain("Nothing was pushed.")
    expect(await branches(other)).toBe("")
    expect(await branches(join(repo.root, "third.git"))).toBe("")
    // Shown again, the same click goes there.
    expect(await take("push")).toMatchObject({ done: true })
    expect((await facts()).pushed).toBe(true)
    await git("remote", "set-url", "--push", "origin", other)
    expect((await facts()).pushed).toBe(false)
  })

  test("a request goes to the repository gh would choose; another host's form opens filled in", async () => {
    await approved("fix/a+b&c")
    await git("remote", "set-url", "origin", "git@github.com:me/web.git")
    expect((await facts()).destination.project).toBe("me/web")
    await git("remote", "add", "upstream", "https://github.com/acme/web.git")
    const shown = await facts()
    expect(shown.destination.project).toBe("acme/web")
    expect(shown.pushTo).toEqual(["github.com/me/web"])
    // From a fork the form's address is not certain: the person gets the repository's page.
    expect(requestPage(shown, "main")).toBe("https://github.com/acme/web")
    await git("config", "remote.origin.gh-resolved", "base")
    expect((await facts()).destination.project).toBe("me/web")

    await git("remote", "remove", "upstream")
    const source = encodeURIComponent("fix/a+b&c")
    for (const [remote, page] of [
      [
        "ssh://git@bitbucket.acme.example:7999/web/app.git",
        `https://bitbucket.acme.example/projects/web/repos/app/pull-requests?create&sourceBranch=refs%2Fheads%2F${source}&targetBranch=refs%2Fheads%2Fmain`,
      ],
      [
        "https://name:secret@bitbucket.org/acme/web.git",
        `https://bitbucket.org/acme/web/pull-requests/new?source=${source}&dest=main`,
      ],
      [
        "git@gitlab.com:acme/tools/web.git",
        `https://gitlab.com/acme/tools/web/-/merge_requests/new?merge_request%5Bsource_branch%5D=${source}&merge_request%5Btarget_branch%5D=main`,
      ],
      // Nobody can tell what these are, so there is no form to guess.
      ["https://code.acme.example/acme/web.git", "https://code.acme.example/acme/web"],
      ["git@code.acme.example:acme/web.git", null],
    ] as const) {
      await git("remote", "set-url", "origin", remote)
      const shown = await facts()
      expect(shown).toMatchObject({ how: "copy" })
      expect(shown.why).toBeUndefined()
      expect(requestPage(shown, "main")).toBe(page)
    }
  })
})

test("another version of an approved file that was staged stays staged", async () => {
  await approved()
  await write("calc.py", "staged version\n")
  await git("add", "calc.py")
  await write("calc.py", "plus\n")
  await git("add", "mean.py")
  const made = await take("commit")
  expect(made).toMatchObject({ done: true })
  expect("note" in made ? made.note : "").toContain("staged another version of calc.py")
  expect(await git("show", ":calc.py")).toBe("staged version")
  expect(await git("show", "HEAD:calc.py")).toBe("plus")
  expect(await status()).toBe("MM calc.py")
})

describe("a file's mode", () => {
  test("changed after the approval is a change: it is shown, and approved before it goes out", async () => {
    await approved()
    await chmod(at("calc.py"), 0o755)
    expect((await stopped("commit")).why).toContain("calc.py changed after your approval")
    const waiting = await landingView(ctx, task)
    expect(waiting?.uncommitted?.changed).toEqual(["calc.py"])
    const kept = await git("hash-object", "calc.py")
    const { patch } = await diffFromApproved(ctx, repo.repo, { "calc.py": `100644 ${kept}` }, 9999)
    expect(patch).toContain("new mode 100755")
    const agreed = await approveChange(ctx, task, waiting?.uncommitted?.now ?? "", waiting?.scope)
    expect(agreed.ok).toBe(true)
    expect((await take("commit")).done).toBe(true)
    expect(await git("ls-tree", "HEAD", "calc.py")).toStartWith("100755")
  })

  test("a hook that changes it in the commit is refused", async () => {
    await approved()
    await hook("pre-commit", "chmod +x calc.py\ngit add calc.py")
    expect((await stopped("commit")).why).toContain("A hook changed calc.py")
    expect(await sha("HEAD")).toBe(start)
  })

  test("an approval an earlier version kept without modes still goes out", async () => {
    await approved()
    const path = join(task.runtimeDir, "landing.json")
    await Bun.write(path, (await Bun.file(path).text()).replace(/"100644 /g, '"'))
    expect(await take("commit")).toMatchObject({ done: true })
  })
})
