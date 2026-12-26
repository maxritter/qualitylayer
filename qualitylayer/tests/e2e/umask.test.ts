// The home is this person's alone, whatever wrote there first. A shell with umask 002 (Ubuntu's default for an ssh login) must not make QualityLayer's own
// folders group-writable: QualityLayer refuses to work in such a folder.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { chmodSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(() => repo.cleanup())

/** Every folder under `root` that a group or others may write to. */
function writableByOthers(root: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(root, { recursive: true }) as string[]) {
    const path = join(root, name)
    const entry = statSync(path, { throwIfNoEntry: false })
    if (entry?.isDirectory() && (entry.mode & 0o022) !== 0) found.push(name)
  }
  return found
}

/** The built CLI, started from a shell whose umask is 002. */
async function underUmask002(args: string[]) {
  const proc = Bun.spawn(["/bin/sh", "-c", 'umask 002 && exec "$0" "$@"', BINARY, ...args], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, out: `${stdout}${stderr}`, json: JSON.parse(stdout || "{}") as { task?: string } }
}

const posix = test.skipIf(process.platform === "win32")

posix("a new home is closed to other accounts, and an older open one is closed", async () => {
  const home = join(repo.home, "fresh")
  const env = { QUALITYLAYER_HOME: home }
  const mode = () => (statSync(home).mode & 0o777).toString(8)
  const set = await repo.run(["settings", "set", "perm", "own"], { env })
  expect(set.code, set.stderr).toBe(0)
  expect(mode()).toBe("700")
  chmodSync(home, 0o755)
  await repo.run(["--version"], { env })
  expect(mode()).toBe("700")
})

describe("a shell with umask 002", () => {
  test.skipIf(process.platform === "win32")(
    "the first commands work and leave no group-writable folder in the QualityLayer home",
    async () => {
      const started = await underUmask002(["task", "start", "add a --version flag", "--json"])
      expect(started.out).not.toContain("Unsafe directory")
      expect(started.code).toBe(0)
      const task = String(started.json.task)
      const next = await underUmask002(["next", "--task", task, "--json"])
      expect(next.out).not.toContain("Unsafe directory")
      expect(next.code).toBe(0)
      const brief = await underUmask002(["brief", "plan", "--task", task, "--json"])
      expect(brief.out).not.toContain("Unsafe directory")
      expect(brief.code).toBe(0)
      expect(writableByOthers(join(repo.home, ".qualitylayer"))).toEqual([])
    },
  )
})
