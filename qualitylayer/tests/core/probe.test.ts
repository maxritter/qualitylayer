// A probe of an agent's command (`--version`, `command -v`) leaves no process behind, even when the
// command is a wrapper script whose subshell loops forever (Zentty's did, 266 times in one day).

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { probe, probeSync, versionTextOf, versionTextOfSync } from "../../src/core/probe.ts"

const posix = process.platform !== "win32"
let dir = ""

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "qualitylayer-probe-"))
})
afterAll(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true })
})

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * A wrapper that starts a looping subshell and records its pid. It then loops itself, as Zentty's
 * does, or (`exitsAtOnce`) prints a version and exits while the subshell still holds its stdout.
 */
function loopingWrapper(name: string, exitsAtOnce = false): { path: string; pidFile: string } {
  const path = join(dir, name)
  const pidFile = join(dir, `${name}.pid`)
  writeFileSync(
    path,
    exitsAtOnce
      ? [
          "#!/bin/sh",
          `(while :; do sleep 0.1; done) &`,
          `echo $! > "${pidFile}"`,
          "echo 1.2.3",
          "exit 0",
        ].join("\n")
      : [
          "#!/bin/sh",
          `real=$( (while :; do sleep 0.1; done) & echo $! > "${pidFile}"; wait )`,
          "while :; do sleep 0.1; done",
        ].join("\n"),
  )
  chmodSync(path, 0o755)
  return { path, pidFile }
}

/**
 * A command that leaves a background program in a session of its own, still holding the command's
 * output: ending the command's group never reaches it, so the pipe stays open for a minute.
 */
function leavesHolder(name: string, then: "exits" | "loops"): { path: string; pidFile: string } {
  const path = join(dir, name)
  const pidFile = join(dir, `${name}.pid`)
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `perl -MPOSIX -e 'setsid(); open(F, ">", $ARGV[0]); print F $$; close F; sleep 60' "${pidFile}" &`,
      `while [ ! -s "${pidFile}" ]; do sleep 0.05; done`,
      "echo 1.2.3",
      then === "exits" ? "exit 0" : "while :; do sleep 0.1; done",
    ].join("\n"),
  )
  chmodSync(path, 0o755)
  return { path, pidFile }
}

const endHolder = (pidFile: string) => {
  process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL")
  rmSync(pidFile)
}

async function gone(pidFile: string): Promise<boolean> {
  const pid = Number(readFileSync(pidFile, "utf8").trim())
  for (let i = 0; i < 30; i++) {
    if (!alive(pid)) return true
    await Bun.sleep(100)
  }
  return false
}

describe.skipIf(!posix)("a probe of a wrapper script", () => {
  test("async: the timeout takes the wrapper's looping subshell down with it", async () => {
    const { path, pidFile } = loopingWrapper("wrap-async")
    const result = await probe([path, "--version"], { timeoutMs: 700 })
    expect(result.timedOut).toBe(true)
    expect(result.status).toBeNull()
    expect(await gone(pidFile)).toBe(true)
  })

  test("sync: the timeout takes the wrapper's looping subshell down with it", async () => {
    const { path, pidFile } = loopingWrapper("wrap-sync")
    const result = probeSync([path, "--version"], { timeoutMs: 1000 })
    expect(result.timedOut).toBe(true)
    expect(result.status).toBeNull()
    expect(await gone(pidFile)).toBe(true)
  })

  test("a wrapper that answers and exits does not leave its subshell running", async () => {
    const { path, pidFile } = loopingWrapper("wrap-exits", true)
    const result = await probe([path, "--version"], { timeoutMs: 3000 })
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe("1.2.3")
    expect(await gone(pidFile)).toBe(true)
    const sync = probeSync([path, "--version"], { timeoutMs: 3000 })
    expect(sync.status).toBe(0)
    expect(sync.stdout.trim()).toBe("1.2.3")
    expect(await gone(pidFile)).toBe(true)
  })

  test("a command that exits answers although a program it left holds its output", async () => {
    const { path, pidFile } = leavesHolder("holder-exits", "exits")
    expect(await probe([path], { timeoutMs: 8000 })).toMatchObject({
      status: 0,
      stdout: "1.2.3\n",
      timedOut: false,
    })
    endHolder(pidFile)
    expect(probeSync([path], { timeoutMs: 8000 })).toMatchObject({
      status: 0,
      stdout: "1.2.3\n",
      timedOut: false,
    })
    endHolder(pidFile)
  }, 30_000)

  test("the timeout answers although a program the command left holds its output", async () => {
    const { path, pidFile } = leavesHolder("holder-loops", "loops")
    expect(await probe([path], { timeoutMs: 3000 })).toMatchObject({
      status: null,
      timedOut: true,
    })
    endHolder(pidFile)
    expect(probeSync([path], { timeoutMs: 3000 })).toMatchObject({ status: null, timedOut: true })
    endHolder(pidFile)
  }, 30_000)

  test("a program that does not exist is a failed probe, not an exception", async () => {
    const missing = join(dir, "no-such-agent")
    const result = await probe([missing, "--version"])
    expect(result.status).toBeNull()
    expect(result.error).toBe("ENOENT")
    const sync = probeSync([missing, "--version"])
    expect(sync.status).toBeNull()
    expect(sync.error).toBe("ENOENT")
  })

  test("a program's exit code and output come through", async () => {
    const path = join(dir, "exits-3")
    writeFileSync(path, "#!/bin/sh\necho out\necho err >&2\nexit 3\n")
    chmodSync(path, 0o755)
    expect(await probe([path])).toMatchObject({ status: 3, stdout: "out\n", stderr: "err\n" })
    expect(probeSync([path])).toMatchObject({ status: 3, stdout: "out\n", stderr: "err\n" })
  })
})

describe.skipIf(!posix)("a version is asked once per process", () => {
  test("the command runs once for a file that has not changed", async () => {
    const path = join(dir, "counted")
    const count = join(dir, "counted.count")
    writeFileSync(path, `#!/bin/sh\necho x >> "${count}"\necho 9.8.7\n`)
    chmodSync(path, 0o755)
    expect((await versionTextOf(path, [path, "--version"]))?.trim()).toBe("9.8.7")
    expect((await versionTextOf(path, [path, "--version"]))?.trim()).toBe("9.8.7")
    expect(versionTextOfSync(path, [path, "--version"])?.trim()).toBe("9.8.7")
    expect(readFileSync(count, "utf8").trim().split("\n")).toHaveLength(1)
  })

  test("a changed command file is asked again", async () => {
    const path = join(dir, "changed")
    writeFileSync(path, "#!/bin/sh\necho 1.0.0\n")
    chmodSync(path, 0o755)
    expect((await versionTextOf(path, [path, "--version"]))?.trim()).toBe("1.0.0")
    writeFileSync(path, "#!/bin/sh\necho 2.0.0 and more\n")
    expect((await versionTextOf(path, [path, "--version"]))?.trim()).toBe("2.0.0 and more")
  })
})
