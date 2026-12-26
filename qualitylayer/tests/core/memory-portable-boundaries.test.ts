import { expect, test } from "bun:test"
import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { memoryCmd } from "../../src/cli/commands/memory.ts"
import { gitObjectId } from "../../src/core/git/object-id.ts"
import { readGitObject } from "../../src/core/memory/git-object.ts"
import { createMemoryService } from "../../src/core/memory/index.ts"
import type { MemoryRecord } from "../../src/memory-contracts.ts"
import { MemoryCatalog } from "../../src/memory-store/catalog.ts"

import { cleanups, fixture, git, input } from "./memory-portable-fixture.ts"

test("startup, search, listing, save and export never restore; explicit CLI import does", async () => {
  const f = await fixture(),
    a = await f.machine("a")
  const saved = await a.service.store(input(a.id))
  await a.service.sharing(a.id, true)
  await a.service.exchange(a.id)
  await a.commit()
  const b = await f.machine("b", a.root)
  await b.service.sharing(b.id, true)
  await b.service.contextVersion(b.id)
  await b.service.list({ project: b.id })
  await b.service.context(b.id, "parser")
  await b.service.store(input(b.id, "Different local lesson"))
  expect((await b.service.exchange(b.id)).imported).toBe(0)
  await expect(b.service.read(saved.id)).rejects.toThrow("not found")
  const run = (args: string[]) => memoryCmd(b.ctx, args, () => createMemoryService(b.ctx))
  const sync = await run(["sync"])
  expect(sync.ok).toBe(false)
  if (!sync.ok) expect(sync.error.message).toContain("retired")
  expect((await run(["import"])).ok).toBe(true)
  expect((await b.service.read(saved.id)).origin).toBe(saved.origin)
})

test("list, read, search and session context retire locally without changing either repository memory folder", async () => {
  const f = await fixture(),
    a = await f.machine("read-boundary")
  const paths = ["bound-0.ts", "bound-1.ts", "bound-2.ts", "bound-3.ts"]
  for (const path of paths) await a.ctx.fs.writeFile(join(a.root, path), "export const value = 1\n")
  await git(a.ctx, "add", "--", ...paths)
  await git(a.ctx, "commit", "-qm", "Bound source files")
  const lessons: MemoryRecord[] = []
  for (const [i, path] of paths.entries())
    lessons.push(await a.service.store({ ...input(a.id, `Bound lesson ${i}`), files: [path] }))
  await a.service.sharing(a.id, true)
  await a.service.exchange(a.id)
  const first = lessons[0] as MemoryRecord
  const copy = await readFile(join(a.root, "docs/memories", first.origin, `${first.id}.json`))
  // The export lock lives in the QualityLayer home, so the work tree has no .qualitylayer folder yet.
  await mkdir(join(a.root, ".qualitylayer"), { recursive: true })
  await rename(join(a.root, "docs/memories"), join(a.root, ".qualitylayer/memories"))
  await mkdir(join(a.root, "docs/memories", first.origin), { recursive: true })
  await a.ctx.fs.writeFile(
    join(a.root, "docs/memories", first.origin, `${first.id}.json`),
    copy.toString(),
  )
  const snapshot = async () => {
    const found = []
    for (const folder of ["docs/memories", ".qualitylayer/memories"])
      for await (const path of new Bun.Glob("**/*").scan({
        cwd: join(a.root, folder),
        onlyFiles: true,
      })) {
        const file = join(a.root, folder, path),
          metadata = await lstat(file)
        found.push([
          `${folder}/${path}`,
          metadata.dev,
          metadata.ino,
          (await readFile(file)).toString("base64"),
        ])
      }
    return found.sort((left, right) => String(left[0]).localeCompare(String(right[0])))
  }
  const original = await snapshot()
  const actions = [
    () => a.service.list({ project: a.id }),
    () => a.service.read((lessons[1] as MemoryRecord).id),
    () => a.service.search(a.id, paths[2] as string),
    () => a.service.context(a.id, paths[3] as string),
  ]
  for (const [i, action] of actions.entries()) {
    await git(a.ctx, "rm", "--", paths[i] as string)
    await git(a.ctx, "commit", "-qm", "Remove one bound file")
    const index = await git(a.ctx, "ls-files", "--stage")
    await action()
    expect(await snapshot()).toEqual(original)
    expect(await git(a.ctx, "ls-files", "--stage")).toBe(index)
    const db = new MemoryCatalog(join(a.home, "memory/catalog.sqlite"))
    try {
      expect(db.read((lessons[i] as MemoryRecord).id)?.state).toBe("retired")
    } finally {
      db.close()
    }
  }
  const exported = await a.service.exchange(a.id)
  expect(exported.issues).toEqual([])
  expect(exported.migrated).toContain("docs/memories")
  for (const lesson of lessons)
    expect(
      JSON.parse(
        await readFile(join(a.root, "docs/memories", lesson.origin, `${lesson.id}.json`), "utf8"),
      ).state,
    ).toBe("retired")
})

test.skipIf(process.platform === "win32")(
  "Git reads an object with this process's temporary folder where the context names none",
  async () => {
    const f = await fixture()
    const { ctx, root } = await f.machine("tmpdir")
    const bin = join(root, "fake-bin")
    await mkdir(bin)
    await writeFile(join(bin, "git"), `#!/bin/sh\nprintf %s "$TMPDIR"\n`, { mode: 0o755 })
    const bare = {
      ...ctx,
      env: { ...ctx.env, get: (name: string) => (name === "PATH" ? bin : undefined) },
    }
    const here = new TextEncoder().encode(process.env.TMPDIR ?? "")
    const oid = gitObjectId("blob", here, "sha1")
    const object = { oid, kind: "blob", maximum: 4096, algorithm: "sha1" } as const
    expect(await readGitObject(bare, root, object)).toEqual(here)
  },
)

test("restore binds index selection and object bytes to the pinned repository across root swaps and ABA", async () => {
  const f = await fixture(),
    source = await f.machine("snapshot-source", undefined, {}, "sha256"),
    foreign = await f.machine("snapshot-foreign", undefined, {}, "sha256")
  const original = await source.service.store(input(source.id, "Original repository lesson"))
  await source.service.sharing(source.id, true)
  await source.service.exchange(source.id)
  await source.commit()
  const foreignLesson = await foreign.service.store(input(foreign.id, "Foreign repository lesson"))
  await foreign.service.sharing(foreign.id, true)
  await foreign.service.exchange(foreign.id)
  await foreign.commit()
  const foreignOid = (
    await git(
      foreign.ctx,
      "rev-parse",
      `:docs/memories/${foreignLesson.origin}/${foreignLesson.id}.json`,
    )
  ).trim()
  let targetRoot = "",
    swapped = false
  const savedRoot = join(f.temp, "snapshot-held-root")
  const swap = async () => {
    await rename(targetRoot, savedRoot)
    await rename(foreign.root, targetRoot)
    swapped = true
  }
  const restore = async () => {
    if (!swapped) return
    await rename(targetRoot, foreign.root)
    await rename(savedRoot, targetRoot)
    swapped = false
  }
  const target = await f.machine("snapshot-target", source.root, {
    readRepositoryObject: async (...args) => {
      await swap()
      try {
        return await readGitObject(args[0], args[1], { ...args[2], oid: foreignOid })
      } finally {
        await restore()
      }
    },
  })
  targetRoot = target.root
  const originalRun = target.ctx.git.run
  target.ctx.git.run = async (cwd, args, options) => {
    if (!args.includes("ls-files")) return originalRun(cwd, args, options)
    await swap()
    const result = await originalRun(cwd, args, options)
    return result
  }
  try {
    await expect(target.service.restoreProject(target.id)).rejects.toThrow()
  } finally {
    await restore()
  }
  await expect(target.service.read(original.id)).rejects.toThrow("not found")
  target.ctx.git.run = originalRun
  const duringBlob = await target.service.restoreProject(target.id)
  expect(duringBlob.imported).toBe(0)
  expect(duringBlob.skipped).toBe(1)
  await expect(target.service.read(foreignLesson.id)).rejects.toThrow("not found")
  const fresh = createMemoryService(target.ctx)
  cleanups.push(() => fresh.close())
  target.ctx.git.run = async (cwd, args, options) => {
    if (!args.includes("ls-files")) return originalRun(cwd, args, options)
    await swap()
    try {
      return await originalRun(cwd, args, options)
    } finally {
      await restore()
    }
  }
  expect((await fresh.restoreProject(target.id)).imported).toBe(1)
  expect((await fresh.read(original.id)).content).toBe(original.content)
  await expect(fresh.read(foreignLesson.id)).rejects.toThrow("not found")
  target.ctx.git.run = originalRun
})
