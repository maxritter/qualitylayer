// A build's revision binds a judge's verdict to the code. The Cockpit asks for it on every refresh
// and it runs the whole change through each file's diff driver, so it is kept by what it was read
// from: the same answer without reading again, and a new one as soon as any of it changes, even an
// edit that keeps the file's size and time.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, rm, stat, symlink, utimes } from "node:fs/promises"
import { join } from "node:path"
import { buildRevision } from "../../src/core/gate/revision.ts"
import type { Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import { addSubmodule } from "../helpers/submodule.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let task: Task
beforeEach(async () => {
  repo = await tmpRepo()
  const base = await repo.git(["rev-parse", "HEAD"])
  const dir = join(repo.repo, "docs", "plans", "t")
  await Bun.write(join(dir, "01-plan.md"), `---\nlayout: three\nbase: ${base}\n---\n\n# Plan\n`)
  await Bun.write(join(repo.repo, "src", "main.ts"), "console.log('built')\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "build"])
  task = { dir, repoRoot: repo.repo } as Task
})
afterEach(() => repo.cleanup())

function recording(): { ctx: Ctx; diffs: () => number } {
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  let diffs = 0
  const run = ctx.git.run
  ctx.git.run = (cwd, args) => {
    if (args[0] === "diff" && args.includes("--binary")) diffs++
    return run(cwd, args)
  }
  return { ctx, diffs: () => diffs }
}

/** The revision as a process that never read it before computes it. */
const fresh = () => buildRevision(realCtx({ env: repo.env, cwd: repo.repo }), task)

test("asked again with nothing changed, the revision is the same and the diff is not read again", async () => {
  const { ctx, diffs } = recording()
  const first = await buildRevision(ctx, task)
  expect(diffs()).toBe(2)
  expect(await buildRevision(ctx, task)).toBe(first)
  expect(diffs()).toBe(2)
  expect(first).toBe(await fresh())
})

test("an edit that keeps the file's size and time, a new file and a commit each give a new revision", async () => {
  const { ctx } = recording()
  const first = await buildRevision(ctx, task)

  const file = join(repo.repo, "src", "main.ts")
  const before = await stat(file)
  await Bun.write(file, "console.log('BUILT')\n")
  await utimes(file, before.atime, before.mtime)
  const edited = await buildRevision(ctx, task)
  expect(edited).not.toBe(first)
  expect(edited).toBe(await fresh())

  await Bun.write(join(repo.repo, "src", "extra.ts"), "export const extra = 1\n")
  const added = await buildRevision(ctx, task)
  expect(added).not.toBe(edited)
  expect(added).toBe(await fresh())

  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "more"])
  const committed = await buildRevision(ctx, task)
  expect(committed).toBe(await fresh())
})

test("a restarted process reuses the saved revision for the same inputs and reads anew when they change", async () => {
  const runtimeDir = join(repo.root, "runtime")
  await Bun.write(join(runtimeDir, ".keep"), "")
  const saved = { ...task, runtimeDir } as Task
  const first = recording()
  const revision = await buildRevision(first.ctx, saved)
  expect(first.diffs()).toBe(2)
  expect(await Bun.file(join(runtimeDir, "build-revision.json")).exists()).toBe(true)
  // A new process (a restarted App) answers from the saved revision without the whole diff.
  const second = recording()
  expect(await buildRevision(second.ctx, saved)).toBe(revision)
  expect(second.diffs()).toBe(0)
  // A change to the inputs is read again, and agrees with a process that saves nothing.
  await Bun.write(join(repo.repo, "src", "main.ts"), "console.log('changed')\n")
  const third = recording()
  const changed = await buildRevision(third.ctx, saved)
  expect(third.diffs()).toBe(2)
  expect(changed).not.toBe(revision)
  expect(changed).toBe(await fresh())
})

test.each([
  ["committed", "git diff --binary <recorded-base> HEAD", " (exit 128)"],
  ["working", "git diff --binary HEAD", " (exit 128)"],
  ["untracked", "untracked file inventory (git ls-files --others --exclude-standard -z)", ""],
] as const)(
  "a failed %s read names its checkout and operation without recording a revision",
  async (failed, operation, exit) => {
    const runtimeDir = join(repo.root, "runtime")
    await Bun.write(join(runtimeDir, ".keep"), "")
    const saved = { ...task, runtimeDir } as Task
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const run = ctx.git.run
    let refusing = true
    let failures = 0
    ctx.git.run = async (cwd, args) => {
      const matches =
        failed === "untracked"
          ? args[0] === "ls-files"
          : args[0] === "diff" &&
            args.includes("--binary") &&
            (failed === "working" ? args[2] === "HEAD" : args[2] !== "HEAD")
      if (refusing && matches) {
        failures++
        return { code: 128, stdout: "synthetic-private-output", stderr: "synthetic-private-error" }
      }
      return run(cwd, args)
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const message = await buildRevision(ctx, saved).then(
        () => "unexpected revision",
        (error: Error) => error.message,
      )
      expect(message).toContain(JSON.stringify(repo.repo))
      expect(message).toContain(`${operation} failed${exit}`)
      expect(message).toContain("No build revision was recorded")
      expect(message).toContain("rerun qualitylayer next")
      expect(message).not.toContain("synthetic-private-output")
      expect(message).not.toContain("synthetic-private-error")
      expect(await Bun.file(join(runtimeDir, "build-revision.json")).exists()).toBe(false)
    }
    expect(failures).toBeGreaterThanOrEqual(2)
    refusing = false
    expect(await buildRevision(ctx, saved)).toBe(await fresh())
    expect(await Bun.file(join(runtimeDir, "build-revision.json")).exists()).toBe(true)
  },
)

test("the cached CLI streams both patches and keeps the previous revision exactly", async () => {
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const git = cachingGit(ctx, { trees: false })
  const base = await repo.git(["rev-parse", "HEAD~"])
  const path = join(repo.repo, "src", "main.ts")
  await Bun.write(path, 'é😀"\\\n'.repeat(160000))
  await Bun.write(join(repo.repo, "bytes.bin"), new Uint8Array([0, 5, 255]))
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "binary and unicode"])
  await Bun.write(path, "changed again\n")
  const patch = async (target: string) => {
    const args = ["diff", "--binary", target, "--", ".", ":(exclude)docs/plans/**"]
    return (await git.run(repo.repo, args)).stdout
  }
  const diff = `${await patch(`${base}...HEAD`)}\0${await patch("HEAD")}`
  expect(diff).toContain("GIT binary patch")
  const streamed: number[] = []
  const run = git.run
  git.run = async (cwd, args, options) => {
    if (args[0] !== "diff" || !args.includes("--binary")) return run(cwd, args, options)
    if (!options?.onStdout) throw new Error("Buffered the whole patch")
    let chunks = 0
    const result = await run(cwd, args, {
      onStdout: (text) => {
        if (text) chunks++
        options.onStdout(text)
      },
    })
    expect(result.stdout).toBe("")
    streamed.push(chunks)
    return result
  }
  const expected = createHash("sha256")
    .update(JSON.stringify({ base, diff, files: [] }))
    .digest("hex")
  expect(await buildRevision({ ...ctx, git }, task)).toBe(expected)
  expect(streamed).toHaveLength(2)
  for (const count of streamed) expect(count).toBeGreaterThan(1)
})

test("a failed stream never saves a partial revision", async () => {
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const run = ctx.git.run
  ctx.git.run = async (cwd, args, options) => {
    if (!options?.onStdout) return run(cwd, args, options)
    options.onStdout("incomplete")
    return { code: 1, stdout: "", stderr: "bad diff" }
  }
  await expect(buildRevision(ctx, task)).rejects.toThrow("No build revision was recorded")
  ctx.git.run = run
  expect(await buildRevision(ctx, task)).toBe(await fresh())
})

test("a new link to a folder is read by where it points", async () => {
  const link = join(repo.repo, "tools")
  for (const folder of ["one", "two"]) await mkdir(join(repo.root, folder))
  await symlink(join(repo.root, "one"), link)
  const first = await fresh()
  expect(await fresh()).toBe(first)
  await rm(link)
  await symlink(join(repo.root, "two"), link)
  expect(await fresh()).not.toBe(first)
})

test("a submodule counts by its commit and by what is changed in its checkout", async () => {
  const inside = await addSubmodule(repo)
  const { ctx } = recording()
  const seen = [await buildRevision(ctx, task)]
  for (const text of ["one\n", "two\n"]) {
    await Bun.write(join(inside, "lib.txt"), text)
    seen.push(await buildRevision(ctx, task))
  }
  await repo.git(["-C", inside, "commit", "--quiet", "-am", "two"])
  seen.push(await buildRevision(ctx, task))
  expect(new Set(seen).size).toBe(4)
  expect(await fresh()).toBe(seen[3] as string)
})

test("a repository of its own that git does not track here counts by its name alone", async () => {
  await repo.git(["init", "--quiet", "clone"])
  await Bun.write(join(repo.repo, "clone", "a.txt"), "a\n")
  const first = await fresh()
  await Bun.write(join(repo.repo, "clone", "a.txt"), "b\n")
  expect(await fresh()).toBe(first)
})
