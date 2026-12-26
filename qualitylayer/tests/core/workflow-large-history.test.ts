import { expect, test } from "bun:test"
import { gateRevision } from "../../src/core/gate/revision.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { workflowChanges } from "../../src/core/git/workflow-changes.ts"
import { WORKING_CLOSED_KEEP_MS } from "../../src/core/git/working-limits.ts"
import {
  clearWorkingRecords,
  closeWorkingRecords,
  workingObjectPath,
} from "../../src/core/git/working-records.ts"
import { taskChanges, taskFileDiff } from "../../src/server/api.ts"
import { workflowReviewSource } from "../../src/server/workflow-review.ts"
import { largeWorkflowHistory } from "../helpers/largeWorkflowHistory.ts"
import { present } from "../helpers/present.ts"

test("349 owned edits across105paths stay readable as metadata without diff work or task writes", async () => {
  const f = await largeWorkflowHistory()
  try {
    let diffs = 0,
      writes = 0
    const ctx = {
      ...f.repo.ctx,
      git: {
        ...f.repo.ctx.git,
        run: (...args: Parameters<typeof f.repo.ctx.git.run>) => {
          if (args[1].includes("--no-index")) diffs++
          return f.repo.ctx.git.run(...args)
        },
      },
      fs: {
        ...f.repo.ctx.fs,
        atomicWrite: async (...args: Parameters<typeof f.repo.ctx.fs.atomicWrite>) => {
          writes++
          return f.repo.ctx.fs.atomicWrite(...args)
        },
      },
    }
    const before = await workflowChanges(ctx, f.task, { metadata: true })
    expect(before.files).toHaveLength(105)
    expect(before.files.reduce((n, file) => n + (file.parts?.length ?? 0), 0)).toBe(349)
    expect(before.files.every((file) => file.additions === null && file.deletions === null)).toBe(
      true,
    )
    expect(diffs).toBe(0)
    const apiInventory = await taskChanges(ctx, f.id, { withDiff: false })
    expect(apiInventory.ok).toBe(true)
    if (!apiInventory.ok) throw new Error(apiInventory.error.message)
    expect(apiInventory.data.files).toHaveLength(105)
    expect(diffs).toBe(0)
    const file = present(before.files[0], "before.files[0]"),
      stamp = file.stamp
    const read = await workflowChanges(ctx, f.task, { page: { path: file.path, revision: stamp } })
    expect(read.page?.diff).toContain("+owned value")
    expect(read.page?.revision).toBe(stamp)
    // The App reads one diff per file, under a version of its own.
    const shown = apiInventory.data.files.find((row) => row.path === file.path)
    const apiRead = await taskFileDiff(ctx, f.id, file.path, { revision: shown?.stamp })
    expect(apiRead.ok).toBe(true)
    if (apiRead.ok) expect(apiRead.data.revision).toBe(shown?.stamp)
    const native = present(
      before.parts.get(present(present(file.parts, "file.parts")[0], "file.parts[0]").stamp),
      "before.parts.get(file.parts[0].stamp)",
    )
    const source = await workflowReviewSource(ctx, f.task, {
      path: file.path,
      stamp: native.view.stamp,
      side: "new",
    })
    expect(source.ok).toBe(true)
    const after = await workflowChanges(ctx, f.task, { metadata: true })
    expect(after.files).toEqual(before.files)
    expect(writes).toBe(0)
    const calls = diffs
    await workflowChanges(ctx, f.task, { page: { path: file.path, revision: stamp } })
    expect(diffs).toBe(calls)
  } finally {
    await f.w.cleanup()
  }
})

test("legacy registered commits return metadata without patches and lazily read only the selected file", async () => {
  const f = await largeWorkflowHistory(0)
  try {
    await f.repo.write({
      "legacy.txt": "legacy own work\n",
      "another-owned.txt": "different own file\n",
    })
    await recordSliceCommit(f.repo.ctx, f.task, await f.repo.commit("registered own change"))
    const calls: string[][] = []
    const ctx = {
      ...f.repo.ctx,
      git: {
        ...f.repo.ctx.git,
        run: (...args: Parameters<typeof f.repo.ctx.git.run>) => {
          calls.push(args[1])
          return f.repo.ctx.git.run(...args)
        },
      },
    }
    const inventory = await workflowChanges(ctx, f.task, { metadata: true })
    const file = present(
      inventory.files.find((file) => file.path === "legacy.txt"),
      'inventory.files.find((file) => file.path === "legacy.txt")',
    )
    expect(inventory.files).toHaveLength(2)
    expect(file.additions).toBeNull()
    expect(calls.some((args) => args[0] === "show" && args.includes("--patch"))).toBe(false)
    const read = await workflowChanges(ctx, f.task, {
      page: { path: file.path, revision: file.stamp },
    })
    expect(read.page?.diff).toContain("+legacy own work")
    expect(read.page?.diff).not.toContain("another-owned.txt")
    expect(calls.filter((args) => args[0] === "show" && args.includes("--patch"))).toHaveLength(1)
    const fullyRead = await workflowChanges(ctx, f.task)
    expect(fullyRead.files.find((row) => row.path === file.path)?.stamp).toBe(file.stamp)
    expect(fullyRead.files.find((row) => row.path === file.path)?.additions).toBe(1)
  } finally {
    await f.w.cleanup()
  }
})

test("saved-source pages keep the existing four-MiB read bound without losing the next version", async () => {
  const f = await largeWorkflowHistory(0)
  try {
    const base = "unchanged line\n".repeat(60_000)
    for (let n = 0; n < 4; n++) await f.append("large.txt", `${base}version ${n}\n`)
    let readBytes = 0,
      diffs = 0
    const original = present(f.repo.ctx.fs.forPublication, "f.repo.ctx.fs.forPublication")
    const ctx = {
      ...f.repo.ctx,
      git: {
        ...f.repo.ctx.git,
        run: (...args: Parameters<typeof f.repo.ctx.git.run>) => {
          if (args[1].includes("--no-index")) diffs++
          return f.repo.ctx.git.run(...args)
        },
      },
      fs: {
        ...f.repo.ctx.fs,
        forPublication: (anchor: string, folder: string) => {
          const safe = original(anchor, folder),
            read = present(safe.readRegularFile, "safe.readRegularFile")
          return {
            ...safe,
            readRegularFile: async (...args: Parameters<typeof read>) => {
              const body = await read(...args)
              if (args[0].includes("working-changes/objects/")) readBytes += body.length
              return body
            },
          }
        },
      },
    }
    const inventory = await workflowChanges(ctx, f.task, { metadata: true }),
      file = present(inventory.files[0], "inventory.files[0]")
    let after: string | undefined,
      parts = 0,
      pages = 0
    do {
      readBytes = 0
      diffs = 0
      const result = await workflowChanges(ctx, f.task, {
        page: { path: file.path, revision: file.stamp, ...(after ? { after } : {}) },
      })
      expect(readBytes).toBeLessThanOrEqual(4 * 1024 * 1024)
      expect(diffs).toBeLessThanOrEqual(128)
      parts += [...(result.page?.diff ?? "").matchAll(/^diff --git /gm)].length
      after = result.page?.next
      pages++
    } while (after)
    expect(parts).toBe(4)
    expect(pages).toBeGreaterThan(1)
  } finally {
    await f.w.cleanup()
  }
})

test("more than128versions of one file page completely and reject changed or forged continuations", async () => {
  const f = await largeWorkflowHistory(257, 1)
  try {
    const metadata = await workflowChanges(f.repo.ctx, f.task, { metadata: true }),
      file = present(metadata.files[0], "metadata.files[0]")
    let after: string | undefined,
      pages = 0,
      diff = ""
    const cursors: string[] = []
    do {
      const projection = await workflowChanges(f.repo.ctx, f.task, {
        page: { path: file.path, revision: file.stamp, ...(after ? { after } : {}) },
      })
      expect(projection.page?.revision).toBe(file.stamp)
      diff += projection.page?.diff ?? ""
      after = projection.page?.next
      if (after) cursors.push(after)
      pages++
    } while (after)
    expect(pages).toBe(3)
    expect([...diff.matchAll(/^diff --git /gm)]).toHaveLength(257)
    expect(diff).toContain("+owned value 256")
    await f.append("unrelated.txt", "another owned file\n")
    const unrelated = await workflowChanges(f.repo.ctx, f.task, {
      page: { path: file.path, revision: file.stamp, after: cursors[0] },
    })
    expect(unrelated.page?.revision).toBe(file.stamp)
    await expect(
      workflowChanges(f.repo.ctx, f.task, {
        page: { path: file.path, revision: file.stamp, after: "foreign" },
      }),
    ).rejects.toThrow()
    await f.append(file.path, "a later owned edit\n")
    await expect(
      workflowChanges(f.repo.ctx, f.task, {
        page: { path: file.path, revision: file.stamp, after: cursors[0] },
      }),
    ).rejects.toThrow("revision changed")
  } finally {
    await f.w.cleanup()
  }
})

test("paged saved diffs exclude an intervening foreign hunk and retain exact source identity", async () => {
  const f = await largeWorkflowHistory(0)
  try {
    await f.repo.write({ "shared.txt": "first-base\nforeign-base\n" })
    await f.append("shared.txt", "first-owned\nforeign-base\n", "first-base\nforeign-base\n")
    await f.repo.write({ "shared.txt": "first-owned\nforeign-later\n" })
    await f.append("shared.txt", "second-owned\nforeign-later\n", "first-owned\nforeign-later\n")
    const gateBefore = await gateRevision(f.repo.ctx, f.task, "final")
    const inventory = await workflowChanges(f.repo.ctx, f.task, { metadata: true }),
      file = present(inventory.files[0], "inventory.files[0]")
    const read = await workflowChanges(f.repo.ctx, f.task, {
      page: { path: file.path, revision: file.stamp },
    })
    expect(read.page?.diff).toContain("+first-owned")
    expect(read.page?.diff).toContain("+second-owned")
    expect(read.page?.diff).not.toContain("+foreign-later")
    const fullyRead = await workflowChanges(f.repo.ctx, f.task)
    expect(fullyRead.files[0]?.stamp).toBe(file.stamp)
    expect(fullyRead.files[0]?.additions).toBe(2)
    expect(await gateRevision(f.repo.ctx, f.task, "final")).toBe(gateBefore)
    await f.append("unrelated.txt", "actual new owned work\n")
    expect(await gateRevision(f.repo.ctx, f.task, "final")).not.toBe(gateBefore)
  } finally {
    await f.w.cleanup()
  }
})

for (const invalidation of ["clear", "expiry"] as const)
  test(`a ${invalidation} during a diff read cannot return or revive the old content`, async () => {
    const f = await largeWorkflowHistory(1, 1)
    try {
      if (invalidation === "expiry") await closeWorkingRecords(f.repo.ctx, f.task)
      let late = false
      const ctx = {
        ...f.repo.ctx,
        clock: {
          ...f.repo.ctx.clock,
          now: () => f.repo.ctx.clock.now() + (late ? WORKING_CLOSED_KEEP_MS + 1 : 0),
        },
        git: {
          ...f.repo.ctx.git,
          run: async (...args: Parameters<typeof f.repo.ctx.git.run>) => {
            const result = await f.repo.ctx.git.run(...args)
            if (args[1].includes("--no-index")) {
              if (invalidation === "clear") await clearWorkingRecords(f.repo.ctx, f.task)
              else late = true
            }
            return result
          },
        },
      }
      await expect(workflowChanges(ctx, f.task, { page: { path: "owned-0.txt" } })).rejects.toThrow(
        "revision changed",
      )
    } finally {
      await f.w.cleanup()
    }
  })

test("missing saved content fails only its read while complete metadata and other owned files remain available", async () => {
  const f = await largeWorkflowHistory(2, 2)
  try {
    const inventory = await workflowChanges(f.repo.ctx, f.task, { metadata: true }),
      file = present(inventory.files[0], "inventory.files[0]")
    const part = present(
      inventory.parts.get(present(present(file.parts, "file.parts")[0], "file.parts[0]").stamp),
      "inventory.parts.get(file.parts[0].stamp)",
    )
    await f.repo.ctx.fs.remove(
      workingObjectPath(f.repo.ctx, present(part.after, "part.after").hash),
    )
    expect((await workflowChanges(f.repo.ctx, f.task, { metadata: true })).files).toHaveLength(2)
    await expect(
      workflowChanges(f.repo.ctx, f.task, { page: { path: file.path } }),
    ).rejects.toThrow("unavailable")
    expect(
      (
        await workflowChanges(f.repo.ctx, f.task, {
          page: { path: present(inventory.files[1], "inventory.files[1]").path },
        })
      ).page?.diff,
    ).toContain("+owned value 1")
  } finally {
    await f.w.cleanup()
  }
})
