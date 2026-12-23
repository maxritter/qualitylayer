// The App reads one diff per file: versions that follow each other are joined, someone else's edit in
// between keeps them apart, what a person marked viewed survives a commit of the same text, and a diff
// of exactly the version shown is read without working out the whole change again.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parsePatchFiles } from "@pierre/diffs"
import { recordOwnWork } from "../../src/cli/commands/hook-work.ts"
import { recordBuildStart, recordSliceCommit } from "../../src/core/git/build-start.ts"
import type { WalkFile, Walkthrough } from "../../src/core/review/walkthrough.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import {
  clearTaskChanges,
  taskFileDiff,
  taskReviewFileSource,
  taskWalkthrough,
} from "../../src/server/api.ts"
import { largeWorkflowHistory } from "../helpers/largeWorkflowHistory.ts"
import { type Repo, world } from "../helpers/lastingWorld.ts"

let w: Awaited<ReturnType<typeof world>>
beforeEach(async () => {
  w = await world()
})
afterEach(() => w.cleanup())

const filesOf = (view: Walkthrough): WalkFile[] => [
  ...view.slices.flatMap((slice) => slice.files),
  ...view.decided,
  ...view.fixes,
  ...(view.untraced ?? []),
]

async function shown(ctx: Ctx, id: string) {
  const view = await taskWalkthrough(ctx, id)
  if (!view.ok) throw new Error(view.error.message)
  return filesOf(view.data)
}

async function shownFile(ctx: Ctx, id: string, path: string) {
  const file = (await shown(ctx, id)).find((each) => each.path === path)
  if (!file) throw new Error(`${path} is not shown`)
  return file
}

async function diffOf(ctx: Ctx, id: string, file: WalkFile) {
  const read = await taskFileDiff(ctx, id, file.path, { revision: file.stamp })
  if (!read.ok) throw new Error(read.error.message)
  return read.data.diff
}

/** An agent without exact edit capture writes a file. */
async function wrote(repo: Repo, task: Task, path: string, content: string) {
  const file = join(repo.dir, path)
  await mkdir(join(file, ".."), { recursive: true })
  await writeFile(file, content)
  await recordOwnWork(
    repo.ctx,
    task,
    {
      session_id: "agy-session",
      tool_name: "write",
      tool_input: { file_path: file, content },
      tool_use_id: `call-${path}-${content.length}`,
    },
    { call: "done" },
  )
}

async function start(files: Record<string, string>) {
  const repo = await w.repo("one-diff")
  await repo.write(files)
  await repo.commit("base")
  const task = await repo.task("Build in steps")
  await recordBuildStart(repo.ctx, task)
  return { repo, task, id: `${repo.ref.id}~${task.slug}` }
}

const commitStep = async (repo: Repo, task: Task, message: string) =>
  recordSliceCommit(repo.ctx, task, await repo.commit(message))

test("two commits and an open edit of one file are one diff, from the start of the task to now", async () => {
  const { repo, task, id } = await start({ "src/app.ts": "one\ntwo\nthree\n" })
  await wrote(repo, task, "src/app.ts", "ONE\ntwo\nthree\n")
  await commitStep(repo, task, "step 1")
  await wrote(repo, task, "src/app.ts", "ONE\ntwo\nTHREE\n")
  await commitStep(repo, task, "step 2")
  await wrote(repo, task, "src/app.ts", "ONE\nTWO\nTHREE\n")
  const file = await shownFile(repo.ctx, id, "src/app.ts")
  expect(file.parts).toHaveLength(1)
  expect(file.status).toBe("M")
  const diff = await diffOf(repo.ctx, id, file)
  expect([...diff.matchAll(/^diff --git /gm)]).toHaveLength(1)
  for (const line of ["-one", "-two", "-three", "+ONE", "+TWO", "+THREE"])
    expect(diff).toContain(`\n${line}`)
  // Both sides of the joined version are readable: the text before the task, and the text now.
  const stamp = file.parts?.[0]?.stamp as string
  const old = await taskReviewFileSource(repo.ctx, id, { path: file.path, stamp, side: "old" })
  expect(old.ok && old.data.content).toBe("one\ntwo\nthree\n")
  const now = await taskReviewFileSource(repo.ctx, id, { path: file.path, stamp, side: "new" })
  expect(now.ok && now.data.content).toBe("ONE\nTWO\nTHREE\n")
})

test("commits alone keep Git's patch, for a new file and for a binary one", async () => {
  const { repo, task, id } = await start({ "keep.txt": "keep\n" })
  await repo.write({ "new.ts": "first\n" })
  await writeFile(join(repo.dir, "logo.bin"), new Uint8Array([0, 1, 2, 0]))
  await commitStep(repo, task, "step 1")
  await repo.write({ "new.ts": "first\nsecond\n" })
  await writeFile(join(repo.dir, "logo.bin"), new Uint8Array([0, 9, 9, 0]))
  await commitStep(repo, task, "step 2")
  const added = await shownFile(repo.ctx, id, "new.ts")
  expect(added.status).toBe("A")
  expect(await diffOf(repo.ctx, id, added)).toContain("@@ -0,0 +1,2 @@")
  const binary = await shownFile(repo.ctx, id, "logo.bin")
  expect(await diffOf(repo.ctx, id, binary)).toContain("Binary files")
})

test("someone else's edit in between keeps the task's own versions apart", async () => {
  const { repo, task, id } = await start({ "shared.txt": "a\nb\nc\n" })
  await repo.write({ "shared.txt": "A\nb\nc\n" })
  await commitStep(repo, task, "own 1")
  await repo.write({ "shared.txt": "A\nforeign\nc\n" })
  await repo.commit("another session")
  await repo.write({ "shared.txt": "A\nforeign\nC\n" })
  await commitStep(repo, task, "own 2")
  const file = await shownFile(repo.ctx, id, "shared.txt")
  expect(file.parts).toHaveLength(2)
  expect(await diffOf(repo.ctx, id, file)).not.toContain("+foreign")
})

test("many saved edits of a file are one diff, and one that was taken back is no change", async () => {
  const f = await largeWorkflowHistory(0)
  try {
    for (const n of [1, 2, 3]) await f.append("counted.txt", `value ${n}\n`)
    await f.append("back.txt", "changed\n", "as it was\n")
    await f.append("back.txt", "as it was\n")
    const file = await shownFile(f.repo.ctx, f.id, "counted.txt")
    expect(file.parts).toHaveLength(1)
    const diff = await diffOf(f.repo.ctx, f.id, file)
    expect(diff).toContain("+value 3")
    expect(diff).not.toContain("value 1")
    expect((await shown(f.repo.ctx, f.id)).map((each) => each.path)).toEqual(["counted.txt"])
  } finally {
    await f.w.cleanup()
  }
})

test("a commit of the same text keeps what the file is known by; another edit does not", async () => {
  const { repo, task, id } = await start({ "src/app.ts": "one\n" })
  await wrote(repo, task, "src/app.ts", "two\n")
  await wrote(repo, task, "src/new.ts", "new\r\nfile\r\n")
  const before = await shownFile(repo.ctx, id, "src/app.ts")
  const windows = await shownFile(repo.ctx, id, "src/new.ts")
  await repo.git("config", "core.autocrlf", "input")
  await commitStep(repo, task, "step 1")
  const committed = await shownFile(repo.ctx, id, "src/app.ts")
  expect(before.content).toBeDefined()
  expect(committed.stamp).not.toBe(before.stamp)
  expect(committed.content).toBe(before.content)
  // A checkout with Windows line endings is committed without them: still the same text.
  expect((await shownFile(repo.ctx, id, "src/new.ts")).content).toBe(windows.content)
  await wrote(repo, task, "src/app.ts", "three\n")
  expect((await shownFile(repo.ctx, id, "src/app.ts")).content).not.toBe(before.content)
})

test("a saved edit and its commit are known by the same content", async () => {
  const f = await largeWorkflowHistory(0)
  try {
    await f.append("saved.txt", "saved text\n")
    const before = await shownFile(f.repo.ctx, f.id, "saved.txt")
    await commitStep(f.repo, f.task, "step 1")
    const after = await shownFile(f.repo.ctx, f.id, "saved.txt")
    expect(after.content).toBe(before.content)
    expect(after.content).toMatch(/^[a-f0-9]{40}$/)
  } finally {
    await f.w.cleanup()
  }
})

test("a shown version is read on its own, even after a newer one; cleared history is not", async () => {
  const f = await largeWorkflowHistory(0)
  try {
    await f.append("kept.txt", "first version\n")
    const file = await shownFile(f.repo.ctx, f.id, "kept.txt")
    await f.append("kept.txt", "second version\n")
    await shown(f.repo.ctx, f.id)
    expect(await diffOf(f.repo.ctx, f.id, file)).toContain("+first version")
    let git = 0
    const run = f.repo.ctx.git.run
    const counted = {
      ...f.repo.ctx,
      git: {
        ...f.repo.ctx.git,
        run: (...args: Parameters<typeof run>) => {
          git++
          return run(...args)
        },
      },
    }
    await diffOf(counted, f.id, file)
    expect(git).toBe(0)
    await clearTaskChanges(f.repo.ctx, f.id)
    expect((await taskFileDiff(f.repo.ctx, f.id, file.path, { revision: file.stamp })).ok).toBe(
      false,
    )
  } finally {
    await f.w.cleanup()
  }
})

test("reading every diff of a change costs one Git process a file, not one inventory a file", async () => {
  const { repo, task, id } = await start({ "keep.txt": "keep\n" })
  const names = Array.from({ length: 30 }, (_, n) => `src/file-${n}.ts`)
  for (const name of names) await wrote(repo, task, name, `export const name = "${name}"\n`)
  const files = await shown(repo.ctx, id)
  expect(files).toHaveLength(names.length)
  const calls: string[] = []
  const run = repo.ctx.git.run
  const counted = {
    ...repo.ctx,
    git: {
      ...repo.ctx.git,
      run: (...args: Parameters<typeof run>) => {
        calls.push(args[1][0] as string)
        return run(...args)
      },
    },
  }
  for (const file of files) expect(await diffOf(counted, id, file)).toContain("+export const name")
  expect(calls).toEqual(names.map(() => "diff"))
})

test("the viewer's parser takes a file whose two texts Git reads as equal", () => {
  const files = parsePatchFiles("diff --git a/src/a.ts b/src/a.ts\n").flatMap((each) => each.files)
  expect(files.map((file) => file.name)).toEqual(["src/a.ts"])
})
