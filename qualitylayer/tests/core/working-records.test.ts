import { expect, test } from "bun:test"
import { join } from "node:path"
import { ownedPartOf, workflowChanges } from "../../src/core/git/workflow-changes.ts"
import {
  admitWorkingRecord,
  clearWorkingRecords,
  closeWorkingRecords,
  deleteWorkingRecords,
  digest,
  readWorkingLedger,
  type WorkingRecord,
  workingDirectory,
  workingObjectPath,
  workingTaskKey,
} from "../../src/core/git/working-records.ts"
import { WORKING_CLOSED_KEEP_MS, WORKING_STORE_MAX_BYTES } from "../../src/core/home-caps.ts"
import { world } from "../helpers/lastingWorld.ts"
import { present } from "../helpers/present.ts"

test("clear and closed-task expiry keep unavailable path identities and never grant another task's shared object", async () => {
  const w = await world()
  try {
    const repo = await w.repo("retained-markers"),
      a = await repo.task("A"),
      b = await repo.task("B")
    const content = "shared saved bytes\n",
      hash = digest(content),
      at = Date.now()
    const record = (task: typeof a, n: number): WorkingRecord => ({
      id: digest(`record-${n}`),
      task: workingTaskKey(task),
      repository: task.repoId,
      session: `session-${n}`,
      agent: "claude-code",
      run: `native-${n}`,
      generation: 1,
      input: digest("fixture"),
      at: at + n,
      end: at + n,
      state: "verified",
      operations: [{ path: `file-${n}.txt`, before: null, after: hash }],
    })
    await admitWorkingRecord(repo.ctx, record(a, 1), new Map([[hash, content]]))
    await admitWorkingRecord(repo.ctx, record(b, 2), new Map([[hash, content]]))
    const before = await workflowChanges(repo.ctx, a),
      stamp = present(
        present(present(before.files[0], "before.files[0]").parts, "before.files[0].parts")[0],
        "before.files[0].parts[0]",
      ).stamp
    await clearWorkingRecords(repo.ctx, a)
    const cleared = await workflowChanges(repo.ctx, a)
    expect(cleared.pending.map((entry) => entry.path)).toContain("file-1.txt")
    expect(ownedPartOf(cleared, "file-1.txt", stamp)).toBeNull()
    expect(await repo.ctx.fs.exists(workingObjectPath(repo.ctx, hash))).toBe(true)
    await closeWorkingRecords(repo.ctx, b)
    const late = {
      ...repo.ctx,
      clock: { ...repo.ctx.clock, now: () => Date.now() + WORKING_CLOSED_KEEP_MS + 1 },
    }
    const expired = await workflowChanges(late, b)
    expect(expired.pending.map((entry) => entry.path)).toContain("file-2.txt")
    expect((await readWorkingLedger(late)).records).toHaveLength(2)
    expect(await repo.ctx.fs.exists(workingObjectPath(repo.ctx, hash))).toBe(false)
    await deleteWorkingRecords(late, b)
    expect((await readWorkingLedger(late)).records.map((row) => row.task)).toEqual([
      workingTaskKey(a),
    ])
  } finally {
    await w.cleanup()
  }
})

test("concurrent admission uses one global byte budget rather than each writer's old size", async () => {
  const w = await world()
  try {
    const repo = await w.repo("global-limit"),
      a = await repo.task("A"),
      b = await repo.task("B")
    const content = "x".repeat(600 * 1024),
      at = Date.now()
    const objects: Record<string, number> = {},
      records: WorkingRecord[] = []
    const occupied = WORKING_STORE_MAX_BYTES - 8 * 1024 * 1024 - 900 * 1024
    for (let n = 0; n < 4; n++) {
      const hash = digest(`existing-${n}`)
      objects[hash] = occupied / 4
      records.push({
        id: digest(`old-${n}`),
        task: digest(`old-task-${n}`),
        repository: "other",
        session: "old",
        agent: "claude-code",
        run: "old",
        generation: 1,
        input: digest("old"),
        at: at - 2,
        end: at - 1,
        state: "verified",
        operations: [{ path: `old-${n}.txt`, before: null, after: hash }],
      })
    }
    await repo.ctx.fs.mkdir(workingDirectory(repo.ctx), { mode: 0o700 })
    await repo.ctx.fs.atomicWrite(
      join(workingDirectory(repo.ctx), "index.json"),
      JSON.stringify({ version: 1, records, objects }),
    )
    const admit = (task: typeof a, n: number) => {
      const text = content + (n ? "y" : ""),
        hash = digest(text)
      return admitWorkingRecord(
        repo.ctx,
        {
          id: digest(`new-${n}`),
          task: workingTaskKey(task),
          repository: task.repoId,
          session: `new-${n}`,
          agent: "claude-code",
          run: "new",
          generation: 1,
          input: digest("new"),
          at,
          end: at,
          state: "verified",
          operations: [{ path: `new-${n}.txt`, before: null, after: hash }],
        },
        new Map([[hash, text]]),
      )
    }
    const settled = await Promise.allSettled([admit(a, 0), admit(b, 1)])
    expect(settled.filter((result) => result.status === "fulfilled" && result.value)).toHaveLength(
      1,
    )
    const current = await readWorkingLedger(repo.ctx)
    expect(
      Object.values(current.objects).reduce((sum, size) => sum + size, 0) + 8 * 1024 * 1024,
    ).toBeLessThanOrEqual(WORKING_STORE_MAX_BYTES)
  } finally {
    await w.cleanup()
  }
})

test("a refresh has one current-source byte budget and never treats unchecked files as current", async () => {
  const w = await world()
  try {
    const repo = await w.repo("current-read-budget"),
      task = await repo.task("bounded current checks")
    const saved = "x".repeat(600 * 1024),
      hash = digest(saved),
      now = Date.now()
    for (let n = 0; n < 6; n++) {
      await admitWorkingRecord(
        repo.ctx,
        {
          id: digest(`budget-${n}`),
          task: workingTaskKey(task),
          repository: task.repoId,
          session: "fixture",
          agent: "claude-code",
          run: "fixture",
          generation: 1,
          input: digest("input"),
          at: now + n,
          end: now + n,
          state: "verified",
          operations: [{ path: `file-${n}.txt`, before: null, after: hash }],
        },
        new Map([[hash, saved]]),
      )
      await repo.write({ [`file-${n}.txt`]: "y".repeat(1024 * 1024) })
    }
    let readBytes = 0
    const original = present(repo.ctx.fs.forPublication, "repo.ctx.fs.forPublication")
    const measured = {
      ...repo.ctx,
      fs: {
        ...repo.ctx.fs,
        forPublication: (anchor: string, folder: string) => {
          const scoped = original(anchor, folder),
            read = present(scoped.readRegularFile, "scoped.readRegularFile")
          return {
            ...scoped,
            readRegularFile: async (...args: Parameters<typeof read>) => {
              const bytes = await read(...args)
              if (anchor === repo.dir) readBytes += bytes.length
              return bytes
            },
          }
        },
      },
    }
    const projection = await workflowChanges(measured, task)
    expect(projection.files).toHaveLength(6)
    expect(readBytes).toBeLessThanOrEqual(4 * 1024 * 1024)
    expect(projection.files.filter((file) => file.current === "unavailable")).toHaveLength(2)
    expect(projection.files.filter((file) => file.current === "changed")).toHaveLength(4)
  } finally {
    await w.cleanup()
  }
})

test("a history beyond one diff-page budget retains every owned version without spawning diff children", async () => {
  const w = await world()
  try {
    const repo = await w.repo("diff-process-budget"),
      task = await repo.task("bounded history")
    const records = Array.from(
      { length: 129 },
      (_, n): WorkingRecord => ({
        id: digest(`event-${n}`),
        task: workingTaskKey(task),
        repository: task.repoId,
        session: "fixture",
        agent: "claude-code",
        run: "fixture",
        generation: 1,
        input: digest("fixture"),
        at: n,
        end: n,
        state: "verified",
        operations: [{ path: "file.txt", before: digest("before"), after: digest("after") }],
      }),
    )
    await repo.ctx.fs.mkdir(workingDirectory(repo.ctx), { mode: 0o700 })
    await repo.ctx.fs.atomicWrite(
      join(workingDirectory(repo.ctx), "index.json"),
      JSON.stringify({ version: 1, records, objects: {} }),
    )
    let diffs = 0
    const measured = {
      ...repo.ctx,
      git: {
        ...repo.ctx.git,
        run: (...args: Parameters<typeof repo.ctx.git.run>) => {
          if (args[1].includes("--no-index")) diffs++
          return repo.ctx.git.run(...args)
        },
      },
    }
    const inventory = await workflowChanges(measured, task)
    expect(inventory.files).toHaveLength(1)
    expect(inventory.files[0]?.parts).toHaveLength(129)
    expect(inventory.files[0]?.additions).toBeNull()
    await expect(workflowChanges(measured, task, { page: { path: "file.txt" } })).rejects.toThrow(
      "unavailable",
    )
    expect(diffs).toBe(0)
  } finally {
    await w.cleanup()
  }
})
