// The ledger is read a chunk of whole lines at a time, never a month whole and never every row decoded
// (a month is tens of megabytes). Over a ledger several chunks long, with text that is not ASCII and a
// call whose rows sit in other tasks and other months, the answers are the ones a plain read gives.

import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  archiveMonths,
  indexSessions,
  type LedgerCall,
  readArchive,
  readLedger,
  readTaskLedger,
} from "../../src/core/cost/ledger.ts"
import { realCtx } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"

const HOME = "/fake-home/test/.qualitylayer"
const taskDir = (n: number) => `${HOME}/projects/p/tasks/t${n}`
const at = (month: string) => Date.parse(`${month}-14T10:00:00Z`)

function row(n: number, month: string, task: number, revision: number, call?: string): LedgerCall {
  return {
    call: call ?? `claude-code:s-${task}:${month}-${n}`,
    at: at(month) + n,
    task: taskDir(task),
    taskId: `p~t${task}`,
    title: `Aufgabe ${task} – größere Änderung ✓`,
    session: `s-${task}`,
    agent: "claude-code",
    role: "session",
    label: null,
    model: "claude-sonnet-5-5",
    input: 1_000,
    output: 500,
    cacheRead: 40_000,
    cacheWrite: 3_000,
    cacheWrite5m: 2_000,
    cacheWrite1h: 1_000,
    usd: 0.5,
    helper: null,
    revision,
  }
}

/** A memory file system that also reads a range of a file, as the real one does. */
function chunked() {
  const { ctx, fs } = memCtx()
  fs.readRange = async (path, offset, length) => {
    const bytes = Buffer.from(await fs.readFile(path), "utf8")
    return bytes.subarray(offset, offset + (length ?? bytes.length)).toString("utf8")
  }
  fs.readByteRange = async (path, offset, length) =>
    Buffer.from(await fs.readFile(path), "utf8").subarray(offset, offset + length)
  return { ctx, fs }
}

/** What a plain read keeps: the highest revision of each call, the later line on a tie. */
function plain(lines: LedgerCall[]): Map<string, LedgerCall> {
  const last = new Map<string, LedgerCall>()
  for (const line of lines) {
    const known = last.get(line.call)
    if ((known?.revision ?? -1) <= (line.revision ?? 0)) last.set(line.call, line)
  }
  return last
}

test("reads over several chunks give a plain read's answers, for every task and across months", async () => {
  const { ctx, fs } = chunked()
  const lines: Record<string, LedgerCall[]> = { "2026-09": [], "2026-10": [] }
  let revision = 0
  // Several megabytes a month: more than two chunks. A shared call is written in both months.
  for (const month of ["2026-09", "2026-10"])
    for (let n = 0; n < 12_000; n++)
      (lines[month] as LedgerCall[]).push(row(n, month, n % 4, ++revision))
  const shared = "claude-code:shared:call"
  const sept = lines["2026-09"] as LedgerCall[]
  const oct = lines["2026-10"] as LedgerCall[]
  // Task 0 wrote it first, task 1 took it over (a higher revision, in the other month), and a late row
  // of task 2 for a call task 3 wrote before: each task must see exactly the calls it ends up with.
  sept.splice(10, 0, row(1, "2026-09", 0, ++revision, shared))
  oct.splice(6_000, 0, row(2, "2026-10", 1, ++revision, shared))
  const lateCall = "claude-code:late:call"
  oct.splice(11_990, 0, row(3, "2026-10", 3, ++revision, lateCall))
  oct.splice(11_995, 0, row(4, "2026-10", 2, ++revision, lateCall))
  for (const [month, rows] of Object.entries(lines))
    await fs.writeFile(
      `${HOME}/cost/${month}.ndjson`,
      `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`,
    )
  expect((await fs.readFile(`${HOME}/cost/2026-10.ndjson`)).length).toBeGreaterThan(4_000_000)

  const expected = plain([...sept, ...oct])
  const all = await readLedger(ctx)
  expect(all).toHaveLength(expected.size)
  expect(new Set(all.map((r) => r.call))).toEqual(new Set(expected.keys()))
  for (let task = 0; task < 4; task++) {
    const mine = [...expected.values()].filter((r) => r.task === taskDir(task)).map((r) => r.call)
    const read = await readTaskLedger(ctx, taskDir(task))
    expect(read.rows.map((r) => r.call).sort()).toEqual(mine.sort())
  }
  const owner = (call: string) => [...expected.values()].find((r) => r.call === call)?.task
  expect(owner(shared)).toBe(taskDir(1))
  expect(owner(lateCall)).toBe(taskDir(2))

  // The older month folds the same rows a plain read keeps of it.
  expect(await archiveMonths(ctx, ["2026-09"])).toEqual(["2026-09"])
  const archive = await readArchive(ctx)
  const inSept = [...plain(sept).values()]
  expect(Object.values(archive.tasks).reduce((sum, t) => sum + t.calls, 0)).toBe(inSept.length)
  expect(archive.tasks[taskDir(0)]?.calls).toBe(inSept.filter((r) => r.task === taskDir(0)).length)
  expect(await fs.exists(`${HOME}/cost/2026-09.ndjson`)).toBe(false)
})

test("a torn row cut inside a character loses no row that follows it, in a read or in the archive", async () => {
  // The same 30,000 rows on a real file system, once whole and once with a torn row among them: an
  // interrupted append that stops after the first byte of "ö" (0xC3 0xB6), then a line follows.
  const rows = Array.from({ length: 30_000 }, (_, n) => row(n, "2026-09", n % 3, n + 1))
  const torn = Buffer.concat([
    Buffer.from('{"call":"claude-code:torn","title":"Gr'),
    Buffer.from([0xc3]),
    Buffer.from("\n"),
  ])
  const archived = async (withTorn: boolean) => {
    const dir = mkdtempSync(join(tmpdir(), "ql-torn-utf8-"))
    try {
      const ctx = realCtx({ env: { HOME: dir, PATH: "/usr/bin:/bin" }, cwd: dir })
      const lines = rows.map((r) => Buffer.from(`${JSON.stringify(r)}\n`, "utf8"))
      if (withTorn) lines.splice(100, 0, torn)
      mkdirSync(join(ctx.home, "cost"), { recursive: true })
      writeFileSync(join(ctx.home, "cost", "2026-09.ndjson"), Buffer.concat(lines))
      const read = (await readLedger(ctx)).length
      expect(await archiveMonths(ctx, ["2026-09"])).toEqual(["2026-09"])
      const totals = Object.values((await readArchive(ctx)).tasks)
      return {
        read,
        calls: totals.reduce((sum, t) => sum + t.calls, 0),
        usd: totals.reduce((sum, t) => sum + t.usd, 0),
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const whole = await archived(false)
  expect(whole.calls).toBe(30_000)
  expect(await archived(true)).toEqual(whole)
})

test("indexing the sessions decodes no row of the ledger to compare it, and counts the rows it wrote", async () => {
  const { ctx, fs } = chunked()
  const month = Array.from({ length: 200 }, (_, n) => row(n, "2026-10", n % 2, n + 1))
  await fs.writeFile(
    `${HOME}/cost/2026-10.ndjson`,
    `${month.map((r) => JSON.stringify(r)).join("\n")}\n`,
  )
  const parse = JSON.parse
  let decoded = 0
  JSON.parse = ((text: string, reviver?: never) => {
    if (typeof text === "string" && text.startsWith('{"call":')) decoded++
    return parse(text, reviver)
  }) as typeof JSON.parse
  try {
    expect(await indexSessions(ctx)).toBe(0)
    const runtimeDir = taskDir(0)
    await fs.writeFile(
      `${HOME}/cost/tasks.json`,
      JSON.stringify({ [runtimeDir]: { runtimeDir, repoId: "p", slug: "t0", stage: "verify" } }),
    )
    expect(await indexSessions(ctx)).toBe(0)
  } finally {
    JSON.parse = parse
  }
  // A known task with no session or review to index needs no ledger rows either.
  expect(decoded).toBe(0)
})
