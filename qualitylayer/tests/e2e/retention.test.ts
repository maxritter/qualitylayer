// `qualitylayer retention sweep` against the built binary and a temp HOME seeded like an old
// machine: six months of cost detail, thousands of parser offsets and live sessions nobody wrote to
// for weeks. After the sweep the home holds its limits, every task's cost reads the same, and a
// second sweep finds nothing.

import { afterAll, beforeAll, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { basename, join } from "node:path"
import { startCockpit } from "../helpers/cockpit.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
})
afterAll(() => repo.cleanup())

const MONTHS = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]

test("old home: three months are archived, 2,000 offsets are left and a second sweep reports nothing", async () => {
  const home = repo.env.QUALITYLAYER_HOME as string
  const task = join(home, "projects", "p", "tasks", "t")
  mkdirSync(join(home, "cost", "offsets"), { recursive: true })
  for (const month of MONTHS) {
    const row = {
      call: `claude-code:s:${month}`,
      at: Date.parse(`${month}-14T10:00:00Z`),
      task,
      taskId: "p~t",
      title: "t",
      session: "s",
      agent: "claude-code",
      role: "session",
      label: null,
      model: "claude-sonnet-5-5",
      input: 100,
      output: 50,
      cacheRead: 4_000,
      cacheWrite: 300,
      cacheWrite5m: 300,
      cacheWrite1h: 0,
      usd: 0.01,
      helper: null,
      revision: 1,
    }
    writeFileSync(join(home, "cost", `${month}.ndjson`), `${JSON.stringify(row)}\n`)
  }
  for (let i = 0; i < 2_500; i++)
    writeFileSync(join(home, "cost", "offsets", `${String(i).padStart(40, "0")}.json`), "{}")
  const stale = new Date("2026-09-01T00:00:00Z")
  for (const session of ["a", "b", "c"]) {
    mkdirSync(join(task, "live", session), { recursive: true })
    const hook = join(task, "live", session, "hook.json")
    writeFileSync(hook, "{}")
    utimesSync(hook, stale, stale)
  }

  const first = await repo.run(["retention", "sweep", "--json", "--now", "2026-10-15"])
  // The report the case prints: the scenario reads it.
  console.log(`sweep report: ${JSON.stringify(first.json)}`)
  expect(first.code).toBe(0)
  expect(first.json).toMatchObject({
    ok: true,
    archivedMonths: ["2026-05", "2026-06", "2026-07"],
    offsets: 500,
    liveSessions: 3,
    skipped: 0,
    overLimit: false,
  })
  expect(readdirSync(join(home, "cost", "offsets"))).toHaveLength(2_000)
  expect(readdirSync(join(task, "live"))).toEqual([])
  expect(
    readdirSync(join(home, "cost"))
      .filter((name) => name.endsWith(".ndjson"))
      .sort(),
  ).toEqual(["2026-08.ndjson", "2026-09.ndjson", "2026-10.ndjson"])
  const archive = await Bun.file(join(home, "cost", "archive.json")).json()
  expect(archive).toMatchObject({
    version: 1,
    archivedThrough: "2026-07",
    months: ["2026-05", "2026-06", "2026-07"],
  })
  expect(archive.tasks[task]).toMatchObject({ calls: 3, tokens: { input: 300, cacheRead: 12_000 } })

  const second = await repo.run(["retention", "sweep", "--json", "--now", "2026-10-15"])
  console.log(`second sweep report: ${JSON.stringify(second.json)}`)
  expect(second.json).toMatchObject({
    ok: true,
    archivedMonths: [],
    offsets: 0,
    liveSessions: 0,
    bindings: 0,
    cut: 0,
    skipped: 0,
  })
  expect(readdirSync(join(home, "cost", "offsets"))).toHaveLength(2_000)
})

test("a date that is not one is refused, and text mode says what was done in plain words", async () => {
  const bad = await repo.run(["retention", "sweep", "--now", "someday"])
  expect(bad.code).toBe(1)
  expect(bad.stdout).toContain("--now needs a date")
  const plain = await repo.run(["retention", "sweep", "--now", "2026-10-15"])
  expect(plain.code).toBe(0)
  expect(plain.stdout).toContain("Nothing to sweep.")
})

test("an idle server with nothing due starts no child at its first timer", async () => {
  const idle = await tmpRepo()
  try {
    const home = idle.env.QUALITYLAYER_HOME as string
    mkdirSync(join(home, "cost"), { recursive: true })
    const now = new Date()
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
    writeFileSync(join(home, "cost", `${month}.ndjson`), "")
    const spawnLog = join(idle.root, "spawns.log")
    idle.env.QUALITYLAYER_SPAWN_LOG = spawnLog
    idle.env.QUALITYLAYER_RETENTION_FIRST_MS = "500"
    const server = await startCockpit(idle)
    try {
      // Past the first timer, with room for a child to start and write its stamp.
      await Bun.sleep(3_000)
      const spawned = existsSync(spawnLog) ? readFileSync(spawnLog, "utf8") : ""
      expect(spawned).not.toContain(basename(BINARY))
      expect(existsSync(join(home, "retention.json"))).toBe(false)
    } finally {
      await server.stop()
    }
  } finally {
    idle.cleanup()
  }
})
