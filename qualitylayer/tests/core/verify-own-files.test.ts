// Verify checks the files the task changed. What was uncommitted before the task, or lies there as
// another task's session left it, is named and not checked. Whatever the task may have written stays
// in, whoever staged, committed or renamed it, and a file no record explains is counted and said.

import { expect, test } from "bun:test"
import { chmod, readFile, rename, utimes } from "node:fs/promises"
import { join } from "node:path"
import { scanPathsForTask } from "../../src/core/code-quality/scanners/task-scans.ts"
import { agentFileOf } from "../../src/core/docs/names.ts"
import { recordBuildStart } from "../../src/core/git/build-start.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import {
  changeWords,
  otherWork,
  taskChange,
  taskDiffCommand,
} from "../../src/core/git/task-change.ts"
import { changeSection } from "../../src/core/review/cross-diff.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { writeCardsFile } from "../helpers/cardFiles.ts"
import { world } from "../helpers/lastingWorld.ts"
import { TASK_CARDS } from "../helpers/taskDocs.ts"

const YOURS = ["notes.md", "price.js", "reports/march.csv", "tool.sh"]

/** What a reviewer sees that runs the command in the repository. */
const seen = (repo: { dir: string }, command: string) =>
  Bun.$`sh -c ${command}`.cwd(repo.dir).quiet().text()

/** A checkout with the person's own uncommitted files, in which a task's build then starts. */
async function started(name: string) {
  const w = await world()
  const repo = await w.repo(name)
  await repo.write({
    "src/cart.js": "one\n",
    "notes.md": "a\n",
    "price.js": "1\n",
    "tool.sh": "x\n",
  })
  const base = await repo.commit("base")
  await repo.write({
    "notes.md": "my notes\n",
    "price.js": "2\n",
    "reports/march.csv": "1,2\n",
    "tool.sh": "y\n",
  })
  const lastWeek = new Date(Date.now() - 7 * 24 * 3_600_000)
  for (const path of YOURS) await utimes(join(repo.dir, path), lastWeek, lastWeek)
  const task = { ...(await repo.task("change the cart")), stage: "verify" as const }
  await patchReadme(repo.ctx, task, { base, base_ref: "main", stage: "verify" })
  // Written while the Plan was made: by the person or by the task, no record says.
  await repo.write({ "during-plan.txt": "?\n" })
  await recordBuildStart(repo.ctx, task)
  return { w, repo, task, base }
}

test("your older files and another task's are left out of the count, the scans and the review", async () => {
  const { w, repo, task, base } = await started("own-files")
  try {
    await repo.write({ "src/cart.js": "two\n", "other.ts": "theirs\n" })
    const edit = (key: string, slug: string, path: string) =>
      recordEdits(repo.ctx, { repo: repo.ref, key, task: slug, cwd: repo.dir, paths: [path] })
    await edit("mine", task.slug, "src/cart.js")
    await edit("theirs", "another-task", "other.ts")
    const change = await taskChange(repo.ctx, task, base)
    expect(change.allFiles).toEqual(["during-plan.txt", "src/cart.js"])
    expect(change.others).toEqual([...YOURS, "other.ts"].sort())
    expect(change.unclear).toEqual(["during-plan.txt"])
    expect(changeWords(change)).toBe(
      "5 other uncommitted files are not part of this task and were not checked. No record says who changed 1 uncommitted file, so it was checked too (`diff.unclear`).",
    )
    expect(await scanPathsForTask(repo.ctx, task)).toEqual(["during-plan.txt", "src/cart.js"])
    const section = await changeSection(repo.ctx, task, `${base}...HEAD`)
    expect(section).toContain("(2 files)")
    const patch = await readFile(join(task.dir, "reviews", "verify-change.diff"), "utf8")
    expect(patch).not.toContain("my notes")
  } finally {
    await w.cleanup()
  }
})

test("a file the task changed is never left out", async () => {
  const { w, repo, task, base } = await started("never-out")
  try {
    // By a script or a subagent no hook saw: written over, renamed, made to run, staged by the
    // person, committed meanwhile. And written over another task's recorded edit.
    await repo.write({ "script.js": "new\n", "notes.md": "rewritten\n", "shared.ts": "theirs\n" })
    await rename(join(repo.dir, "price.js"), join(repo.dir, "cost.js"))
    await chmod(join(repo.dir, "tool.sh"), 0o755)
    await recordEdits(repo.ctx, {
      repo: repo.ref,
      key: "theirs",
      task: "another-task",
      cwd: repo.dir,
      paths: ["shared.ts"],
    })
    await repo.write({ "shared.ts": "theirs, then ours\n" })
    await repo.git("add", "script.js")
    const files = ["cost.js", "during-plan.txt", "notes.md", "price.js", "script.js", "shared.ts"]
    const loose = await taskChange(repo.ctx, task, base)
    expect(loose.allFiles).toEqual([...files, ...(process.platform === "win32" ? [] : ["tool.sh"])])
    expect(loose.others.filter((path) => path !== "tool.sh")).toEqual(["reports/march.csv"])
    // The reviewers read what is counted: the older record of the other task hides nothing.
    expect(await otherWork(repo.ctx, task)).not.toContain("shared.ts")
    await repo.git("add", "shared.ts")
    expect(await seen(repo, await taskDiffCommand(repo.ctx, task, base))).toContain("then ours")
    await repo.git("reset", "-q", "shared.ts")
    await repo.git("add", "reports")
    await repo.git("commit", "-q", "-m", "committed meanwhile")
    const committed = await taskChange(repo.ctx, task, base)
    expect(committed.committed).toEqual(["reports/march.csv", "script.js"])
    expect(committed.allFiles).toContain("reports/march.csv")
  } finally {
    await w.cleanup()
  }
})

test("a file another task left counts once somebody made it executable", async () => {
  const { w, repo, task, base } = await started("made-to-run")
  try {
    await repo.write({ "theirs.sh": "echo\n", "theirs-runs.sh": "echo\n" })
    await chmod(join(repo.dir, "theirs-runs.sh"), 0o755)
    await recordEdits(repo.ctx, {
      ...{ repo: repo.ref, key: "theirs", task: "another-task", cwd: repo.dir },
      paths: ["theirs.sh", "theirs-runs.sh"],
    })
    const left = ["theirs-runs.sh", "theirs.sh"]
    expect((await taskChange(repo.ctx, task, base)).others).toEqual(expect.arrayContaining(left))
    if (process.platform === "win32") return
    await chmod(join(repo.dir, "theirs.sh"), 0o755)
    const change = await taskChange(repo.ctx, task, base)
    expect(change.unclear).toContain("theirs.sh")
    expect(change.others).toContain("theirs-runs.sh")
  } finally {
    await w.cleanup()
  }
})

test("the reviewers' command leaves out any number of other files", async () => {
  const w = await world()
  try {
    const repo = await w.repo("many-others")
    const names = Array.from({ length: 60 }, (_, n) => `notes/it's ${n}.md`)
    const all = (text: string) => Object.fromEntries(names.map((name) => [name, text]))
    await repo.write({ "src/cart.js": "one\n", ...all("a\n") })
    const base = await repo.commit("base")
    await repo.write(all("my notes\n"))
    const lastWeek = new Date(Date.now() - 7 * 24 * 3_600_000)
    for (const name of names) await utimes(join(repo.dir, name), lastWeek, lastWeek)
    const task = { ...(await repo.task("change the cart")), stage: "verify" as const }
    await patchReadme(repo.ctx, task, { base, base_ref: "main", stage: "verify" })
    await recordBuildStart(repo.ctx, task)
    await repo.write({ "src/cart.js": "two\n" })
    const command = await taskDiffCommand(repo.ctx, task, base)
    expect(command.length).toBeLessThan(500)
    const text = await seen(repo, command)
    expect(text).toContain("+two")
    expect(text).not.toContain("my notes")
  } finally {
    await w.cleanup()
  }
})

test("a name with brackets leaves out that file alone, and is shown when it is the task's", async () => {
  const w = await world()
  try {
    const repo = await w.repo("brackets")
    await repo.write({ "src/[id].ts": "a\n", "src/i.ts": "a\n" })
    const base = await repo.commit("base")
    const task = await repo.task("change the route")
    await repo.write({ "src/[id].ts": "route\n", "src/i.ts": "letter\n" })
    const letter = await seen(repo, await taskDiffCommand(repo.ctx, task, base, ["src/[id].ts"]))
    expect(letter).toContain("+letter")
    expect(letter).not.toContain("+route")
    const many = ["src/i.ts", ...Array.from({ length: 60 }, (_, n) => `notes/${n}.md`)]
    const route = await seen(repo, await taskDiffCommand(repo.ctx, task, base, many))
    expect(route).toContain("+route")
    expect(route).not.toContain("+letter")
    // Another command for the same task does not change what the first one shows.
    const first = await taskDiffCommand(repo.ctx, task, base, many)
    await taskDiffCommand(repo.ctx, task, "HEAD..HEAD", many)
    expect(await seen(repo, first)).toContain("+route")
    await repo.write({ "src/new.ts": "new\n" })
    const command = await taskDiffCommand(repo.ctx, task, base, many)
    const list = await readFile(command.split("< '")[1]?.slice(0, -1) ?? "", "utf8")
    expect(list.split("\0").filter(Boolean)).toEqual([
      ":(literal)src/[id].ts",
      ":(literal)src/new.ts",
    ])
    const none = ["src/[id].ts", ...many]
    expect(await seen(repo, await taskDiffCommand(repo.ctx, task, base, none))).toBe("")
  } finally {
    await w.cleanup()
  }
})

test("a file the cards name, and every file without a recorded start, counts", async () => {
  const { w, repo, task, base } = await started("named")
  try {
    await writeCardsFile(
      join(task.dir, agentFileOf("implement")),
      TASK_CARDS.replace("`scripts/build.ts`", "`price.js`"),
    )
    const change = await taskChange(repo.ctx, task, base)
    expect(change.allFiles).toContain("price.js")
    expect(change.others).not.toContain("price.js")
    await repo.ctx.fs.remove(join(task.runtimeDir, "build-start.json"))
    const whole = await taskChange(repo.ctx, task, base)
    expect(whole.allFiles).toEqual(["during-plan.txt", ...YOURS])
    expect(whole.unclear).toEqual([])
    expect(changeWords(whole)).toBe("")
  } finally {
    await w.cleanup()
  }
})
