import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { nativeProcess } from "../../src/core/run/processes.ts"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"

function fleet() {
  const root = mkdtempSync(join(tmpdir(), "qualitylayer-test-built-app-"))
  const home = join(root, "home")
  mkdirSync(home)
  const state = join(root, "state")
  mkdirSync(state)
  return {
    root,
    repo: root,
    env: { PATH: process.env.PATH ?? "", TMPDIR: tmpdir(), HOME: home, QUALITYLAYER_HOME: state },
  }
}

test("the built browser fixture selects its supplied immutable binary and rejects a missing lease", () => {
  const own = fleet()
  try {
    expect(builtAppBinary(own.root, process.execPath)).toBe(process.execPath)
    expect(() => builtAppBinary(own.root, join(own.root, "absent"))).toThrow(
      "QUALITYLAYER_TEST_BINARY does not exist",
    )
    expect(existsSync(join(own.root, "dist"))).toBe(false)
  } finally {
    rmSync(own.root, { recursive: true, force: true })
  }
})

test("a readiness error stops the saved native process and descendants before deleting its fixture", async () => {
  const own = fleet()
  let pid = 0
  let childPid = 0
  const script = `const child = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], {cwd: process.cwd(), env: process.env, stdout: 'ignore', stderr: 'ignore'}); await Bun.write('child.pid', String(child.pid)); setInterval(() => {}, 1000)`
  await expect(
    withBuiltAppProcess(process.execPath, ["-e", script], own, async (server) => {
      pid = server.pid as number
      for (let n = 0; n < 100 && !existsSync(join(own.root, "child.pid")); n++) await Bun.sleep(10)
      childPid = Number(readFileSync(join(own.root, "child.pid"), "utf8"))
      expect(nativeProcess(childPid)).not.toBeNull()
      throw new Error("injected pairing failure")
    }),
  ).rejects.toThrow("injected pairing failure")
  expect(pid).toBeGreaterThan(0)
  expect(childPid).toBeGreaterThan(0)
  expect(nativeProcess(pid)).toBeNull()
  expect(nativeProcess(childPid)).toBeNull()
  expect(existsSync(own.root)).toBe(false)
})

test("an already exited parent retains its fixture instead of asserting its unknown children exited", async () => {
  const own = fleet()
  try {
    await expect(
      withBuiltAppProcess(
        process.execPath,
        ["-e", "setTimeout(() => process.exit(0), 100)"],
        own,
        async (server, stop) => {
          await new Promise<void>((resolve) => server.once("close", () => resolve()))
          await stop()
        },
      ),
    ).rejects.toThrow("fixture retained")
    expect(existsSync(own.root)).toBe(true)
  } finally {
    rmSync(own.root, { recursive: true, force: true })
  }
})

test("a failed executable spawn removes its fixture only after the child close event", async () => {
  const own = fleet()
  await expect(
    withBuiltAppProcess(join(own.root, "missing"), [], own, async () => {
      throw new Error("readiness must not run")
    }),
  ).rejects.toThrow("ENOENT")
  expect(existsSync(own.root)).toBe(false)
})

test("the Bun bridge refuses a mismatched saved native identity without signaling the child", async () => {
  const own = fleet()
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
    cwd: own.root,
    env: own.env,
    stdout: "ignore",
    stderr: "ignore",
  })
  try {
    const identity = nativeProcess(child.pid)
    expect(identity).not.toBeNull()
    const probe = Bun.spawn(
      [
        process.execPath,
        new URL("../helpers/built-app-process.ts", import.meta.url).pathname,
        "stop",
        String(child.pid),
        JSON.stringify({ ...identity, nativeStart: "different-start" }),
      ],
      {
        cwd: own.root,
        env: own.env,
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    expect(await probe.exited).not.toBe(0)
    expect(await new Response(probe.stderr).text()).toContain("no longer matches")
    expect(nativeProcess(child.pid)?.nativeStart).toBe(identity?.nativeStart)
  } finally {
    child.kill()
    await child.exited
    rmSync(own.root, { recursive: true, force: true })
  }
})
