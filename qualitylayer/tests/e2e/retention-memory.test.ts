// The sweep's memory on a home with a long cost history. Before an archive the sweep reads every known
// task's transcripts into the ledger. Done in the server it held 755 MB of private memory and the
// system kept 2 GB of it; read whole, the ledger took five times its size. Now the server starts
// `qualitylayer retention sweep` as a process of its own, which reads the ledger a chunk of lines at
// a time: the server's own footprint does not move, and the process stays far below the ledger's size
// times five. The ledger here is a tenth of the 245 MB a heavy month-to-month history reaches.

import { expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { startCockpit } from "../helpers/cockpit.ts"
import { processRows, sampleProcess } from "../helpers/measure.ts"
import { BINARY, ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const MB = 1024 * 1024
const TASKS = 40
const ROWS = 60_000

/** Three kept months of cost detail (about 25 MB each) and two old ones to archive, for 40 tasks. */
function seed(home: string): number {
  const cost = join(home, "cost")
  mkdirSync(cost, { recursive: true })
  const dirs: string[] = []
  const tasks: Record<string, unknown> = {}
  for (let i = 0; i < TASKS; i++) {
    const runtimeDir = join(home, "projects", "p", "tasks", `t${i}`)
    mkdirSync(runtimeDir, { recursive: true })
    dirs.push(runtimeDir)
    tasks[runtimeDir] = {
      runtimeDir,
      repoId: "p",
      slug: `t${i}`,
      title: `Task ${i}`,
      stage: "verify",
    }
  }
  writeFileSync(join(cost, "tasks.json"), `${JSON.stringify(tasks)}\n`)
  let revision = 0
  let bytes = 0
  const now = new Date()
  const month = (back: number) => {
    const at = new Date(now.getFullYear(), now.getMonth() - back, 14, 10)
    return { name: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`, at }
  }
  for (const [back, rows] of [
    [4, 500],
    [3, 500],
    [2, ROWS],
    [1, ROWS],
    [0, ROWS],
  ] as const) {
    const { name, at } = month(back)
    const lines: string[] = []
    for (let n = 0; n < rows; n++) {
      const t = n % TASKS
      lines.push(
        JSON.stringify({
          call: `claude-code:s-${t}:${name}-msg_${String(n).padStart(8, "0")}`,
          at: at.getTime() + n * 1000,
          task: dirs[t],
          taskId: `p~t${t}`,
          title: `Task ${t}`,
          session: `s-${t}`,
          agent: "claude-code",
          role: "session",
          label: null,
          model: "claude-sonnet-5-5",
          input: 1000,
          output: 500,
          cacheRead: 40_000,
          cacheWrite: 3_000,
          cacheWrite5m: 2_000,
          cacheWrite1h: 1_000,
          usd: 0.5,
          helper: null,
          revision: ++revision,
        }),
      )
    }
    const text = `${lines.join("\n")}\n`
    bytes += text.length
    writeFileSync(join(cost, `${name}.ndjson`), text)
  }
  return bytes
}

const archivedMonths = (home: string): string[] => {
  try {
    return JSON.parse(readFileSync(join(home, "cost", "archive.json"), "utf8")).months as string[]
  } catch {
    return []
  }
}

test("the server starts its sweep as a process of its own: its footprint stays flat and the process stays small", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    const home = repo.env.QUALITYLAYER_HOME as string
    const ledger = seed(home)
    expect(ledger).toBeGreaterThan(60 * MB)
    const spawnLog = join(repo.root, "spawns.log")
    repo.env.QUALITYLAYER_SPAWN_LOG = spawnLog
    repo.env.QUALITYLAYER_RETENTION_FIRST_MS = "1500"
    const server = await startCockpit(repo)
    await Bun.sleep(1_000)
    const before = sampleProcess(server.pid).privateBytes
    let peakServer = before
    let peakChild = 0
    const deadline = Date.now() + 240_000
    let finished = 0
    while (Date.now() < deadline) {
      peakServer = Math.max(peakServer, sampleProcess(server.pid).privateBytes)
      for (const { pid, ppid } of processRows()) {
        if (ppid !== server.pid) continue
        try {
          peakChild = Math.max(peakChild, sampleProcess(pid).privateBytes)
        } catch {
          // ended between the listing and the read
        }
      }
      if (archivedMonths(home).length >= 2) finished++
      if (finished >= 3) break
      await Bun.sleep(100)
    }
    const after = sampleProcess(server.pid).privateBytes
    console.log(
      `ledger ${Math.round(ledger / MB)} MB; server before ${Math.round(before / MB)} peak ${Math.round(peakServer / MB)} after ${Math.round(after / MB)} MB; sweep process peak ${Math.round(peakChild / MB)} MB`,
    )
    expect(archivedMonths(home)).toHaveLength(2)
    // The sweep ran as a child the server started (counted in its own spawn log), not in the server.
    expect(existsSync(spawnLog) && readFileSync(spawnLog, "utf8").includes(basename(BINARY))).toBe(
      true,
    )
    expect(peakServer - before).toBeLessThan(30 * MB)
    expect(after - before).toBeLessThan(30 * MB)
    // The ledger is 80 MB; read whole, a sweep took five times that.
    expect(peakChild).toBeLessThan(200 * MB)
    await server.stop()
  } finally {
    repo.cleanup()
  }
}, 300_000)
