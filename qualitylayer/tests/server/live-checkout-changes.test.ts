// Files a task's sessions edited without an exact saved edit (an agent the capture cannot follow) and
// files edited in a second checkout the approved Plan names: Files, the per-file diff, both sides'
// sources and the walkthrough's slices read them from the checkout itself.

import { expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { recordOwnWork } from "../../src/cli/commands/hook-work.ts"
import { recordBuildStart } from "../../src/core/git/build-start.ts"
import { editsDir } from "../../src/core/git/session-edits/records.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import {
  taskChanges,
  taskFileDiff,
  taskReviewFileSource,
  taskWalkthrough,
} from "../../src/server/api.ts"
import { type Repo, world } from "../helpers/lastingWorld.ts"

const SESSION = "antigravity-session"

/** One `write` tool call as Antigravity's normalized PostToolUse hook reports it. */
async function wrote(ctx: Ctx, task: Task, file: string, content: string) {
  await mkdir(join(file, ".."), { recursive: true })
  await writeFile(file, content)
  await recordOwnWork(
    ctx,
    task,
    {
      session_id: SESSION,
      tool_name: "write",
      tool_input: { file_path: file, content },
      tool_use_id: `call-${file}`,
    },
    { call: "done" },
  )
}

async function changed(ctx: Ctx, id: string) {
  const changes = await taskChanges(ctx, id)
  if (!changes.ok) throw new Error(changes.error.message)
  return changes.data
}

async function diffOf(ctx: Ctx, id: string, path: string) {
  const diff = await taskFileDiff(ctx, id, path)
  if (!diff.ok) throw new Error(diff.error.message)
  return diff.data.diff
}

async function sourceOf(ctx: Ctx, id: string, path: string, stamp: string, side: "old" | "new") {
  const read = await taskReviewFileSource(ctx, id, { path, stamp, side })
  return read.ok ? read.data.content : null
}

const stampOf = (files: { path: string; parts?: { stamp: string }[] }[], path: string) => {
  const stamp = files.find((file) => file.path === path)?.parts?.at(-1)?.stamp
  if (!stamp) throw new Error(`${path} has no part`)
  return stamp
}

test("an agent without exact edit capture shows its edited file, diff and both sources", async () => {
  const w = await world()
  try {
    const repo = await w.repo("no-capture")
    await repo.write({ "src/app.py": "def run():\n    return 1\n" })
    await repo.commit("base")
    const task = await repo.task("antigravity build")
    const id = `${repo.ref.id}~${task.slug}`
    await recordBuildStart(repo.ctx, task)
    await wrote(repo.ctx, task, join(repo.dir, "src/app.py"), "def run():\n    return 2\n")
    await wrote(repo.ctx, task, join(repo.dir, "src/new.py"), "NEW = True\n")

    const changes = await changed(repo.ctx, id)
    expect(changes.files.map((file) => file.path).sort()).toEqual(["src/app.py", "src/new.py"])
    const app = changes.files.find((file) => file.path === "src/app.py")
    expect(app?.status).toBe("M")
    expect([app?.additions, app?.deletions]).toEqual([1, 1])
    expect(changes.files.find((file) => file.path === "src/new.py")?.status).toBe("A")
    expect(changes.changeScope?.pending.map((row) => row.path)).not.toContain("Agent")

    const diff = await diffOf(repo.ctx, id, "src/app.py")
    expect(diff).toContain("-    return 1")
    expect(diff).toContain("+    return 2")
    expect(diff).toContain("a/src/app.py")
    expect(await diffOf(repo.ctx, id, "src/new.py")).toContain("+NEW = True")

    const stamp = stampOf(changes.files, "src/app.py")
    expect(await sourceOf(repo.ctx, id, "src/app.py", stamp, "old")).toBe(
      "def run():\n    return 1\n",
    )
    expect(await sourceOf(repo.ctx, id, "src/app.py", stamp, "new")).toBe(
      "def run():\n    return 2\n",
    )
    // A later edit changes the file's identity; the earlier version is no longer readable.
    await writeFile(join(repo.dir, "src/app.py"), "def run():\n    return 3\n")
    expect(await sourceOf(repo.ctx, id, "src/app.py", stamp, "new")).toBeNull()
    expect(stampOf((await changed(repo.ctx, id)).files, "src/app.py")).not.toBe(stamp)
  } finally {
    await w.cleanup()
  }
})

test("a file changed before the build stays out; one changed again shows only the build's edit", async () => {
  const w = await world()
  try {
    const repo = await w.repo("baseline")
    await repo.write({ "pre.txt": "pre\n", "mixed.txt": "one\ntwo\nthree\n" })
    await repo.commit("base")
    const task = await repo.task("baseline build")
    const id = `${repo.ref.id}~${task.slug}`
    // The planning session touched both files; the build starts with them dirty.
    await wrote(repo.ctx, task, join(repo.dir, "pre.txt"), "pre, edited before the build\n")
    await wrote(repo.ctx, task, join(repo.dir, "mixed.txt"), "one-before\ntwo\nthree\n")
    await recordBuildStart(repo.ctx, task)
    await wrote(repo.ctx, task, join(repo.dir, "mixed.txt"), "one-before\ntwo\nthree-build\n")

    const changes = await changed(repo.ctx, id)
    expect(changes.files.map((file) => file.path)).toEqual(["mixed.txt"])
    expect(changes.changeScope?.pending).toContainEqual({
      path: "pre.txt",
      reason: "Present before this build; not attributed to this workflow.",
    })
    const diff = await diffOf(repo.ctx, id, "mixed.txt")
    expect(diff).toContain("+three-build")
    expect(diff).not.toContain("+one-before")
    expect((await taskFileDiff(repo.ctx, id, "pre.txt")).ok).toBe(false)
  } finally {
    await w.cleanup()
  }
})

async function twoCheckouts() {
  const w = await world()
  const repo = await w.repo("primary")
  const evaluation: Repo = await w.repo("evaluation")
  await evaluation.write({ "src/judge.py": "MODEL = 'opus'\n" })
  await evaluation.commit("evaluation base")
  await w.repo("outside")
  const task = await repo.task("build across two checkouts")
  const plan = join(task.dir, "01-plan.md")
  const scope = `## Scope\n\n### In scope\n\n- **Repository:** \`${evaluation.dir}\`\n`
  const drafted = await Bun.file(plan).text()
  await writeFile(
    plan,
    drafted.replace(/## Scope\n\n<!--[\s\S]*?-->\n/, () => scope),
  )
  await mkdir(join(task.dir, "agents"), { recursive: true })
  await writeFile(
    join(task.dir, "agents/02-implement.md"),
    [
      "# For agents: two checkouts · the build",
      "",
      "## Task cards",
      "",
      "### Slice 1: The judge uses Gemini",
      "",
      "After this slice the judge names Gemini.",
      "",
      "- [ ] T1 Switch the judge model",
      "",
      "**Validation:** automated: `pytest`",
      "",
      "#### T1",
      "- **Objective:** Switch the judge model.",
      "- **Files:** `evaluation/src/judge.py`",
      "- **Trivial:** a constant.",
      "- **Done when:**",
      "  - the judge names Gemini",
      "  - verify: `pytest`",
      "",
      "## Proof order",
      "",
      "- A1 · after slice 1",
      "",
    ].join("\n"),
  )
  await recordBuildStart(repo.ctx, task)
  return { w, repo, evaluation, task, id: `${repo.ref.id}~${task.slug}` }
}

test("an approved second checkout's edited file shows under its folder name with its diff and sources", async () => {
  const f = await twoCheckouts()
  try {
    const { repo, evaluation, task, id } = f
    await wrote(repo.ctx, task, join(evaluation.dir, "src/judge.py"), "MODEL = 'gemini'\n")
    await wrote(repo.ctx, task, join(f.w.root, "outside/secret.txt"), "not approved\n")
    // A record naming a path out of the checkout is never read.
    const record = join(editsDir(repo.ctx, evaluation.ref.id), `${keyOf(SESSION)}.json`)
    const kept = JSON.parse(await Bun.file(record).text())
    kept.files["../outside/secret.txt"] = Date.now()
    await writeFile(record, JSON.stringify(kept))

    const changes = await changed(repo.ctx, id)
    expect(changes.files.map((file) => file.path)).toEqual(["evaluation/src/judge.py"])
    const diff = await diffOf(repo.ctx, id, "evaluation/src/judge.py")
    expect(diff).toContain("a/evaluation/src/judge.py")
    expect(diff).toContain("-MODEL = 'opus'")
    expect(diff).toContain("+MODEL = 'gemini'")
    const stamp = stampOf(changes.files, "evaluation/src/judge.py")
    expect(await sourceOf(repo.ctx, id, "evaluation/src/judge.py", stamp, "old")).toBe(
      "MODEL = 'opus'\n",
    )
    expect(await sourceOf(repo.ctx, id, "evaluation/src/judge.py", stamp, "new")).toBe(
      "MODEL = 'gemini'\n",
    )
    for (const path of [
      "../outside/secret.txt",
      "evaluation/../outside/secret.txt",
      "outside/secret.txt",
      "evaluation/src/../../outside/secret.txt",
    ]) {
      expect((await taskFileDiff(repo.ctx, id, path)).ok).toBe(false)
      expect(await sourceOf(repo.ctx, id, path, stamp, "new")).toBeNull()
    }
  } finally {
    await f.w.cleanup()
  }
})

test("the walkthrough places a second checkout's file in the slice whose card Files name it", async () => {
  const f = await twoCheckouts()
  try {
    const { repo, evaluation, task, id } = f
    await wrote(repo.ctx, task, join(evaluation.dir, "src/judge.py"), "MODEL = 'gemini'\n")
    const view = await taskWalkthrough(repo.ctx, id)
    if (!view.ok) throw new Error(view.error.message)
    const slice = view.data.slices.find((row) => row.n === 1)
    expect(slice?.files.map((file) => file.path)).toEqual(["evaluation/src/judge.py"])
    expect(slice?.files[0]?.tasks).toEqual(["T1"])
    expect(view.data.decided.map((file) => file.path)).toEqual([])
    expect(view.data.totals.files).toBe(1)
  } finally {
    await f.w.cleanup()
  }
})
