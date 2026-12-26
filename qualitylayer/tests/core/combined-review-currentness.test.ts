import { expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { reviewSettled } from "../../src/core/gate/gate.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { recordMoved } from "../../src/core/moved.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { listTasks, loadTask } from "../../src/core/task/store.ts"
import { readAssignment, verificationContextRevision } from "../../src/core/verification.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { present } from "../helpers/present.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"

async function reviewed() {
  // The same task at its final approval for every test: walked once, restored after each cleanup.
  const repo = await cachedRepo("reviewed", async (fresh) => {
    await runAgent(fresh, "add a --version flag", { build: true, verify: [true], stopAt: "final" })
  })
  try {
    const bare = realCtx({ env: repo.env, cwd: repo.repo })
    // The context the command line runs a command in (main.ts): answers about commits and refs are
    // kept as long as HEAD, the refs and the index stand.
    const ctx: Ctx = { ...bare, git: cachingGit(bare, { trees: false }) }
    const found = await resolveRepo(ctx)
    if (!found.ok) throw Error(found.error.message)
    const row = (await listTasks(ctx, found.data)).find((task) => task.stage === "verify")
    if (!row) throw Error("fixture did not reach the final approval")
    const task = await loadTask(ctx, found.data, row.slug)
    if (!task) throw Error("missing fixture task")
    const assignment = await readAssignment(ctx, task)
    expect(assignment?.combined).toBe(true)
    expect(assignment?.result).toBe("pass")
    return { repo, ctx, task, assignment: present(assignment, "assignment") }
  } catch (error) {
    repo.cleanup()
    throw error
  }
}

async function reviewerCommit(f: Awaited<ReturnType<typeof reviewed>>) {
  await mkdir(join(f.repo.repo, "tests"), { recursive: true })
  await writeFile(
    join(f.repo.repo, "tests", "reviewer.test.ts"),
    "// Independent reviewer regression addition.\n",
  )
  await f.repo.git(["add", "tests/reviewer.test.ts"])
  await f.repo.git(["commit", "--quiet", "-m", "test: independent reviewer boundary"])
  await recordSliceCommit(f.ctx, f.task, (await f.repo.git(["rev-parse", "HEAD"])).trim())
}

test("real combined review retains its pass after only reviewer tests and records are committed", async () => {
  const f = await reviewed()
  try {
    await reviewerCommit(f)
    expect(await verificationContextRevision(f.ctx, f.task)).toBe(f.assignment.context)
    expect(await reviewSettled(f.ctx, f.task)).toBe(true)
    const originalRun = f.ctx.git.run.bind(f.ctx.git)
    for (const failedRead of ["diff", "ls-files"]) {
      f.ctx.git.run = async (cwd, args) =>
        args[0] === failedRead
          ? { code: 128, stdout: "", stderr: "fixture Git read failure" }
          : originalRun(cwd, args)
      const blocked = await reviewSettled(f.ctx, f.task).then(
        (settled) => !settled,
        () => true,
      )
      expect(blocked).toBe(true)
      f.ctx.git.run = originalRun
    }
    // The quick comparison of the combined review cannot be read in full (its bounded diff
    // overflows), or the receipt is an older one without its recorded source. Either used to
    // withdraw the pass by itself. Since the content rule (review findings 6 and row 7: a file
    // counts as changed only when its bytes differ from what the judge read, and no receipt is
    // withdrawn without a changed file), the full comparison with the judged commit decides: the
    // task's production files hold the judged bytes, and the only commit since is the reviewer's
    // tests, so the pass stands. A git read that fails still blocks (the two cases above).
    f.ctx.git.run = async (cwd, args, options) =>
      args[0] === "diff" && args.includes("--quiet")
        ? { code: 0, stdout: " ".repeat(1024 * 1024), stderr: "" }
        : originalRun(cwd, args, options)
    expect(await reviewSettled(f.ctx, f.task)).toBe(true)
    f.ctx.git.run = originalRun
    const legacy = { ...f.assignment }
    delete legacy.source
    await f.ctx.fs.writeFile(join(f.task.runtimeDir, "verification.json"), JSON.stringify(legacy))
    expect(await reviewSettled(f.ctx, f.task)).toBe(true)
    // What still withdraws it: production code of the task that is not what the judge read.
    const main = join(f.repo.repo, "src", "main.ts")
    await writeFile(main, `${await readFile(main, "utf8")}\n// Post-review production change.\n`)
    await f.repo.git(["add", "src/main.ts"])
    await f.repo.git(["commit", "--quiet", "-m", "post-review production change"])
    expect(await reviewSettled(f.ctx, f.task)).toBe(false)
  } finally {
    f.repo.cleanup()
  }
})

test("automatic moved-tree retention is bookkeeping, while an ordinary tactical deviation stays bound", async () => {
  const f = await reviewed()
  try {
    const before = await verificationContextRevision(f.ctx, f.task)
    const path = join(f.task.dir, "agents/02-implement.md")
    const log = await f.ctx.fs.readFile(path)
    const moved = await recordMoved(
      f.ctx,
      f.task,
      { iteration: 1, exercised: ["tests/reviewer.test.ts"], others: [] },
      "verification round 1",
      log,
    )
    await f.ctx.fs.writeFile(path, moved)
    expect(await verificationContextRevision(f.ctx, f.task)).toBe(before)
    await f.ctx.fs.writeFile(
      path,
      appendToSection(moved, "Notes", "- Plan (tactical): change the counting algorithm"),
    )
    expect(await verificationContextRevision(f.ctx, f.task)).not.toBe(before)
    expect(!(await reviewSettled(f.ctx, f.task))).toBe(true)
  } finally {
    f.repo.cleanup()
  }
})

test("committed, staged, dirty and untracked owned production changes stay unverified", async () => {
  for (const kind of ["committed", "staged", "dirty", "untracked"] as const) {
    const f = await reviewed()
    try {
      await reviewerCommit(f)
      if (kind === "untracked") {
        await writeFile(join(f.repo.repo, "src", "new-owned.ts"), "export const changed = true\n")
        const outline = join(f.task.dir, "agents/02-implement.md")
        await writeFile(
          outline,
          (await readFile(outline, "utf8")).replace(
            /(\*\*Files:\*\*[^\n]*)/,
            "$1, `src/new-owned.ts`",
          ),
        )
      } else {
        const main = join(f.repo.repo, "src", "main.ts")
        await writeFile(
          main,
          `${await readFile(main, "utf8")}\n// Post-review production change.\n`,
        )
        if (kind !== "dirty") await f.repo.git(["add", "src/main.ts"])
        if (kind === "committed") {
          await f.repo.git(["commit", "--quiet", "-m", "post-review production change"])
          await recordSliceCommit(f.ctx, f.task, (await f.repo.git(["rev-parse", "HEAD"])).trim())
        }
      }
      expect(await reviewSettled(f.ctx, f.task)).toBe(false)
    } finally {
      f.repo.cleanup()
    }
  }
})

test("external planned inputs cannot be hidden by the combined-review exemption", async () => {
  const f = await reviewed()
  try {
    await reviewerCommit(f)
    const external = join(f.repo.root, "external-input.ts")
    await writeFile(external, "export const external = 1\n")
    const outline = join(f.task.dir, "agents/02-implement.md")
    await writeFile(
      outline,
      (await readFile(outline, "utf8")).replace(/(\*\*Files:\*\*[^\n]*)/, `$1, \`${external}\``),
    )
    expect(!(await reviewSettled(f.ctx, f.task))).toBe(true)
    await writeFile(external, "export const external = 2\n")
    expect(!(await reviewSettled(f.ctx, f.task))).toBe(true)
  } finally {
    f.repo.cleanup()
  }
})
