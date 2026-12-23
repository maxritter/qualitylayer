import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sweepLeftFixtures } from "../../scripts/test-lifecycle.ts"

let base = ""
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "ql-fixture-sweep-"))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const HOUR = 3_600_000

function folder(name: string, ageHours: number, owner?: string): string {
  const path = join(base, name)
  mkdirSync(join(path, "repo"), { recursive: true })
  if (owner !== undefined) writeFileSync(join(path, "owner.pid"), owner)
  const at = new Date(Date.now() - ageHours * HOUR)
  utimesSync(path, at, at)
  return path
}

test("removes only the fixtures of runs that are gone", () => {
  const gone = String(Bun.spawnSync([process.execPath, "--version"]).pid)
  folder("qualitylayer-test-gone01", 1, gone)
  folder("qualitylayer-test-old001", 25)

  folder("qualitylayer-test-live01", 48, String(process.pid))
  folder("qualitylayer-test-fresh1", 0, gone)
  folder("qualitylayer-test-today1", 20)
  folder("qualitylayer-test-kept01", 48, "kept\n")
  folder("qualitylayer-test-profile-abc123", 48, gone)
  folder("someone-elses", 48, gone)
  symlinkSync(folder("target", 48), join(base, "qualitylayer-test-link01"))

  sweepLeftFixtures(base)
  expect(readdirSync(base).sort()).toEqual([
    "qualitylayer-test-fresh1",
    "qualitylayer-test-kept01",
    "qualitylayer-test-link01",
    "qualitylayer-test-live01",
    "qualitylayer-test-profile-abc123",
    "qualitylayer-test-today1",
    "someone-elses",
    "target",
  ])
})

test.skipIf(process.platform === "win32")("leaves a folder a process still works in", async () => {
  const gone = String(Bun.spawnSync([process.execPath, "--version"]).pid)
  const path = folder("qualitylayer-test-busy01", 48, gone)
  const child = Bun.spawn(
    [process.execPath, "-e", 'process.stdout.write("ready");process.stdin.resume()'],
    { env: { ...process.env, HOME: path }, stdin: "pipe", stdout: "pipe" },
  )
  try {
    await child.stdout.getReader().read()
    sweepLeftFixtures(base)
    expect(readdirSync(base)).toEqual(["qualitylayer-test-busy01"])
  } finally {
    child.kill()
    await child.exited
  }
})
