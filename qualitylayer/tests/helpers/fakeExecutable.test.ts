import { expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fakeExecutable } from "./fakeExecutable.ts"

test("a program of one name and one source is compiled once and copied after", async () => {
  const dirs = [1, 2, 3].map(() => mkdtempSync(join(tmpdir(), "ql-fake-exe-test-")))
  const builds = spyOn(Bun, "spawnSync")
  try {
    const source = `console.log("one:" + (process.argv[2] ?? ""))\n`
    const a = fakeExecutable(dirs[0] as string, "stub", source, { nativeIdentity: true })
    const b = fakeExecutable(dirs[1] as string, "stub", source, { nativeIdentity: true })
    const c = fakeExecutable(dirs[2] as string, "other", source, { nativeIdentity: true })
    const compiles = builds.mock.calls.filter((call) => (call[0] as string[])[1] === "build")
    expect(compiles).toHaveLength(2)
    for (const binary of [a, b, c]) {
      const run = Bun.spawnSync([binary, "x"])
      expect(run.exitCode).toBe(0)
      expect(run.stdout.toString().trim()).toBe("one:x")
    }
  } finally {
    builds.mockRestore()
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  }
})

test("a program another process of the run compiled is copied from the run's shared folder, under any name", () => {
  const shared = mkdtempSync(join(tmpdir(), "ql-fake-exe-shared-"))
  const dirs = [1, 2].map(() => mkdtempSync(join(tmpdir(), "ql-fake-exe-test-")))
  const before = process.env.QUALITYLAYER_TEST_SHARED_DIR
  // A program that never asks its name: `pi`, `grok` and `gh` are one program.
  const source = `console.log("shared")\n`
  try {
    const first = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `import { fakeExecutable } from ${JSON.stringify(join(import.meta.dir, "fakeExecutable.ts"))}
fakeExecutable(process.env.FIRST_DIR, "first", ${JSON.stringify(source)}, { nativeIdentity: true })`,
      ],
      {
        env: { ...process.env, QUALITYLAYER_TEST_SHARED_DIR: shared, FIRST_DIR: dirs[0] as string },
      },
    )
    expect(first.exitCode).toBe(0)
    process.env.QUALITYLAYER_TEST_SHARED_DIR = shared
    const builds = spyOn(Bun, "spawnSync")
    try {
      const second = fakeExecutable(dirs[1] as string, "second", source, { nativeIdentity: true })
      expect(builds.mock.calls.filter((call) => (call[0] as string[])[1] === "build")).toHaveLength(
        0,
      )
      expect(Bun.spawnSync([second]).stdout.toString().trim()).toBe("shared")
    } finally {
      builds.mockRestore()
    }
  } finally {
    if (before === undefined) delete process.env.QUALITYLAYER_TEST_SHARED_DIR
    else process.env.QUALITYLAYER_TEST_SHARED_DIR = before
    for (const dir of [shared, ...dirs]) rmSync(dir, { recursive: true, force: true })
  }
})
