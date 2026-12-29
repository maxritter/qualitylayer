// What stopped test runs left in the temp folder, removed before a new run starts.
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RUN_PREFIX } from "./test-lifecycle.ts"
import { endProcesses, orphans, processesIn, recordedOwnerGone } from "./test-reaper.ts"

const STALE_MS = 30 * 60 * 1000
/** What `tmpRepo` makes: a fixture of a run without this runner's own folder lies directly in the temp folder. */
const FIXTURE_NAME = /^qualitylayer-test-[A-Za-z0-9]{6}$/
const UNOWNED_MS = 24 * 60 * 60 * 1000

function ownerAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/**
 * Whether a fixture folder was left behind: its `owner.pid` names a process that is gone, or it has no
 * such file and is over a day old. A file that names no process (`kept`) keeps the folder.
 */
function fixtureLeft(path: string, now: number): boolean {
  const info = lstatSync(path)
  if (!info.isDirectory()) return false
  const age = now - info.mtimeMs
  if (age < STALE_MS) return false
  let owner: string
  try {
    owner = readFileSync(join(path, "owner.pid"), "utf8")
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" && age > UNOWNED_MS
  }
  return recordedOwnerGone(owner, ownerAlive)
}

/** Remove the fixture folders of stopped runs; one a process still works in stays. */
export function sweepLeftFixtures(base = tmpdir(), now = Date.now()): void {
  for (const name of readdirSync(base)) {
    if (!FIXTURE_NAME.test(name)) continue
    const path = join(base, name)
    try {
      if (fixtureLeft(path, now) && processesIn(path).length === 0)
        rmSync(path, { recursive: true, force: true })
    } catch {}
  }
}

/** Records and pictures of earlier runs go after a day: they had grown to 18 GB. */
export function sweepOldResults(root: string, now = Date.now()): void {
  for (const folder of ["test-runs", "ui-test-results"].map((name) => join(root, "dist", name))) {
    if (!existsSync(folder)) continue
    for (const name of readdirSync(folder)) {
      const path = join(folder, name)
      try {
        if (now - lstatSync(path).mtimeMs > UNOWNED_MS)
          rmSync(path, { recursive: true, force: true })
      } catch {}
    }
  }
}

export function sweepStaleRunsAndOrphans(): void {
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(RUN_PREFIX)) continue
    const path = join(tmpdir(), name)
    try {
      if (Date.now() - statSync(path).mtimeMs < STALE_MS) continue
      const owner = Number(readFileSync(join(path, "owner.pid"), "utf8"))
      if (Number.isSafeInteger(owner) && owner > 0 && ownerAlive(owner)) continue
      rmSync(path, { recursive: true, force: true })
    } catch {}
  }
  const leftBefore = orphans()
  if (leftBefore.length > 0) {
    endProcesses(leftBefore, 0)
    console.log(
      `Ended ${leftBefore.length} process${leftBefore.length === 1 ? "" : "es"} earlier test runs left running`,
    )
  }
  sweepLeftFixtures()
}
