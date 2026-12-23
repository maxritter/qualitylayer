import { expect, spyOn, test } from "bun:test"
import * as fs from "node:fs"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { windowsProcessBirth } from "../../src/core/run/windows.ts"
import { killTreeAndWait, killTreeAndWaitSync } from "../helpers/processTree.ts"
import * as fixtures from "../helpers/tmpRepo.ts"

const { removeOwnedFixtureDirectory, tmpRepo } = fixtures

for (const cleanup of [killTreeAndWait, killTreeAndWaitSync])
  test.skipIf(process.platform !== "win32")(
    `${cleanup.name} accepts a native exited Windows child and preserves a live bystander`,
    async () => {
      const bystander = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
        stdout: "ignore",
        stderr: "ignore",
      })
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          "process.stdout.write('ready');await new Response(Bun.stdin.stream()).text()",
        ],
        { stdin: "pipe", stdout: "pipe", stderr: "ignore" },
      )
      try {
        await child.stdout.getReader().read()
        expect(windowsProcessBirth(child.pid)).not.toBeNull()
        child.stdin.end()
        expect(await child.exited).toBe(0)
        expect(windowsProcessBirth(child.pid)).toBeNull()
        await cleanup(child.pid)
        expect(windowsProcessBirth(bystander.pid)).not.toBeNull()
      } finally {
        child.stdin.end()
        if (child.exitCode === null) child.kill("SIGKILL")
        bystander.kill("SIGKILL")
        await Promise.all([child.exited, bystander.exited])
      }
    },
  )

test("Windows fixture cleanup retries transient locks on its exact root", () => {
  const parent = mkdtempSync(join(tmpdir(), "ql-fixture-cleanup-"))
  const root = mkdtempSync(join(parent, "owned-"))
  const sibling = mkdtempSync(join(parent, "other-"))
  const remove = fs.rmSync
  let attempts = 0
  const spy = spyOn(fs, "rmSync").mockImplementation((path, options) => {
    expect(path).toBe(root)
    if (++attempts < 3) throw Object.assign(new Error("owned directory locked"), { code: "EBUSY" })
    remove(path, options)
  })
  try {
    removeOwnedFixtureDirectory(root, true)
    expect(attempts).toBe(3)
    expect(existsSync(root)).toBe(false)
    expect(existsSync(sibling)).toBe(true)
  } finally {
    spy.mockRestore()
    rmSync(parent, { recursive: true, force: true })
  }
})

test("a permanent Windows fixture lock remains an error within five seconds", () => {
  const locked = Object.assign(new Error("owned directory locked"), { code: "EPERM" })
  const spy = spyOn(fs, "rmSync").mockImplementation(() => {
    throw locked
  })
  const start = Date.now()
  try {
    expect(() => removeOwnedFixtureDirectory("owned-root", true)).toThrow(locked)
    expect(Date.now() - start).toBeGreaterThanOrEqual(4900)
  } finally {
    spy.mockRestore()
  }
}, 10_000)

for (const [windows, code] of [
  [false, "EBUSY"],
  [true, "EACCES"],
] as const)
  test(`fixture cleanup immediately preserves ${windows ? "nontransient" : "non-Windows"} ${code}`, () => {
    let attempts = 0
    const error = Object.assign(new Error("cleanup refused"), { code })
    const spy = spyOn(fs, "rmSync").mockImplementation(() => {
      attempts++
      throw error
    })
    try {
      expect(() => removeOwnedFixtureDirectory("owned-root", windows)).toThrow(error)
      expect(attempts).toBe(1)
    } finally {
      spy.mockRestore()
    }
  })

test("tmpRepo cleanup completes registered shutdown before removing its root", async () => {
  const repo = await tmpRepo()
  let stopped = false
  repo.onCleanup(() => {
    stopped = true
  })
  const remove = fs.rmSync
  const spy = spyOn(fs, "rmSync").mockImplementation((path, options) => {
    expect(path).toBe(repo.root)
    expect(stopped).toBe(true)
    remove(path, options)
  })
  try {
    repo.cleanup()
    expect(existsSync(repo.root)).toBe(false)
  } finally {
    spy.mockRestore()
    repo.cleanup()
  }
})

for (const persistent of [false, true])
  test.skipIf(process.platform !== "win32")(
    `native Windows fixture ${persistent ? "retains a permanently locked root and reports failure" : "removes a root after its owned child releases the cwd lock"}`,
    async () => {
      const parent = mkdtempSync(join(tmpdir(), "ql-native-fixture-cleanup-"))
      const root = mkdtempSync(join(parent, "owned-"))
      const sibling = mkdtempSync(join(parent, "other-"))
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          `console.log('ready');${persistent ? "setInterval(()=>{},1000)" : "setTimeout(()=>process.exit(0),500)"}`,
        ],
        { cwd: root, stdout: "pipe", stderr: "ignore" },
      )
      try {
        const reader = child.stdout.getReader()
        expect(new TextDecoder().decode((await reader.read()).value)).toContain("ready")
        reader.releaseLock()
        if (persistent) {
          expect(() => removeOwnedFixtureDirectory(root)).toThrow()
          expect(existsSync(root)).toBe(true)
          expect(child.exitCode).toBeNull()
        } else {
          removeOwnedFixtureDirectory(root)
          expect(existsSync(root)).toBe(false)
          await child.exited
        }
        expect(existsSync(sibling)).toBe(true)
      } finally {
        if (child.exitCode === null) child.kill("SIGKILL")
        await child.exited
        removeOwnedFixtureDirectory(parent)
      }
    },
  )
