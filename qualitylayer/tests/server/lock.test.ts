// One Cockpit per machine: the lock names the live server, a dead pid does not
// count, and only the owner of a lock may clear it.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { powershell } from "../../src/core/platform.ts"
import { type NativeProcess, nativeProcess } from "../../src/core/run/processes.ts"
import { pidAlive } from "../../src/core/self.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import {
  clearLock,
  clearLockSync,
  cockpitUrl,
  ensureCockpit,
  liveLock,
  lockPath,
  readLock,
  waitForLock,
  writeLock,
} from "../../src/server/lock.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let home: string
let ctx: Ctx

/** A pid that certainly belongs to nobody: a child that has already exited. */
async function deadPid(): Promise<number> {
  const child = Bun.spawn([process.execPath, "-e", "process.exit(0)"])
  await child.exited
  return child.pid
}

/** What every lock records about the server that wrote it: a lock without these reads as none. */
const IDENTITY = { version: "12.0.0", build: "fixture-build", exe: "/fixture/bin/qualitylayer" }

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "qualitylayer-lock-"))
  ctx = realCtx({ env: { HOME: home, QUALITYLAYER_NO_COCKPIT: "1" }, cwd: home })
})

afterEach(() => rmSync(home, { recursive: true, force: true }))

describe("the Cockpit lock", () => {
  test("is owner-only and round-trips", async () => {
    const lock = { pid: process.pid, port: 41999, token: "t".repeat(32), started: 1, ...IDENTITY }
    await writeLock(ctx, lock)
    if (process.platform === "win32") {
      const [code, result] = powershell(
        "$qlAcl = Get-Acl -LiteralPath $qlInput; " +
          "$qlAllowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544'); " +
          "$qlForeign = @($qlAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference.Value -notin $qlAllowed }); " +
          "[Console]::Write(($qlAcl.AreAccessRulesProtected -and $qlForeign.Count -eq 0))",
        lockPath(ctx),
        // A cold Windows PowerShell on an arm64 runner takes longer than the default 15 seconds.
        60_000,
      )
      expect(code).toBe(0)
      expect(result).toBe("True")
    } else expect(statSync(lockPath(ctx)).mode & 0o777).toBe(0o600)
    expect(await readLock(ctx)).toEqual(lock)
    expect(await liveLock(ctx)).toEqual(lock)
  })

  test("a lock whose process is gone is not live, also when its pid still answers", async () => {
    const pid = await deadPid()
    expect(pidAlive(pid)).toBe(false)
    await writeLock(ctx, { pid, port: 41999, token: "x", started: 1, ...IDENTITY })
    expect(await readLock(ctx)).not.toBeNull()
    expect(await liveLock(ctx)).toBeNull()

    const lock = { pid: process.pid, port: 41999, token: "x", started: 1, ...IDENTITY }
    await writeLock(ctx, lock)
    expect(pidAlive(process.pid)).toBe(true)
    expect(await liveLock(ctx, () => null)).toBeNull()
    expect(await readLock(ctx)).toEqual(lock)
  })

  test("native lookup uncertainty remains an error and other identities are refused", async () => {
    const lock = { pid: process.pid, port: 41999, token: "x", started: 1, ...IDENTITY }
    await writeLock(ctx, lock)
    const uncertain = new Error("fixture live identity unreadable")
    await expect(
      liveLock(ctx, () => {
        throw uncertain
      }),
    ).rejects.toBe(uncertain)
    const own: NativeProcess = (process.platform === "win32"
      ? null
      : nativeProcess(process.pid)) ?? {
      pid: process.pid,
      parent: process.ppid,
      pgid: process.pid,
      uid: process.getuid?.() ?? 0,
      nativeStart: "fixture:precise-birth",
      processStart: "fixture",
      zombie: false,
    }
    expect(await liveLock(ctx, () => own)).toEqual(lock)
    for (const other of [
      { ...own, pid: process.pid + 1 },
      ...(process.getuid === undefined ? [] : [{ ...own, uid: own.uid + 1 }]),
      { ...own, nativeStart: "" },
      { ...own, zombie: true },
      { ...own, exiting: true },
    ])
      expect(await liveLock(ctx, () => other)).toBeNull()
    expect(await readLock(ctx)).toEqual(lock)
  })

  test("a damaged lock file reads as no lock", async () => {
    await ctx.fs.mkdir(ctx.home)
    await ctx.fs.writeFile(lockPath(ctx), "{ not json")
    expect(await readLock(ctx)).toBeNull()
    await ctx.fs.writeFile(lockPath(ctx), JSON.stringify({ pid: "1", port: 1 }))
    expect(await readLock(ctx)).toBeNull()
  })

  test("only the owner clears a lock, and the synchronous clear never throws", async () => {
    await writeLock(ctx, { pid: process.pid, port: 41999, token: "x", started: 1, ...IDENTITY })
    await clearLock(ctx, process.pid + 1)
    expect(await readLock(ctx)).not.toBeNull()
    await clearLock(ctx, process.pid)
    expect(await readLock(ctx)).toBeNull()

    await writeLock(ctx, { pid: process.pid, port: 41999, token: "x", started: 1, ...IDENTITY })
    clearLockSync(ctx.home, process.pid + 1)
    expect(await readLock(ctx)).not.toBeNull()
    clearLockSync(ctx.home, process.pid)
    expect(await readLock(ctx)).toBeNull()
    expect(() => clearLockSync(join(ctx.home, "missing", "deeper"), process.pid)).not.toThrow()
  })

  test("a gate reuses the live Cockpit and never spawns one when told not to", async () => {
    expect(await ensureCockpit(ctx, { explicit: false })).toBeNull()
    const lock = { pid: process.pid, port: 41999, token: "x", started: 1, ...IDENTITY }
    await writeLock(ctx, lock)
    expect(await ensureCockpit(ctx, { explicit: false })).toEqual(lock)
  })

  test("the URL carries no key and, for a task, its route", () => {
    expect(cockpitUrl({ port: 41999 })).toBe("http://127.0.0.1:41999/")
    expect(cockpitUrl({ port: 41999 }, "proj~2026-09-18-x")).toBe(
      "http://127.0.0.1:41999/#/task/proj~2026-09-18-x",
    )
  })
})

describe("waiting for a started server's lock", () => {
  /** A clock that only counts: each sleep adds its time, and `at` runs once that much has passed. */
  function counting(at?: { after: number; run: () => Promise<void> }) {
    const clock = { passed: 0, fired: false }
    const slow: Ctx = {
      ...ctx,
      clock: {
        now: () => clock.passed,
        sleep: async (ms) => {
          clock.passed += ms
          if (at && !clock.fired && clock.passed >= at.after) {
            clock.fired = true
            await at.run()
          }
        },
      },
    }
    return { slow, clock }
  }
  const lock = { pid: process.pid, port: 41999, token: "t".repeat(32), started: 1, ...IDENTITY }

  test("waiting returns the lock the moment it appears and gives up only after the time it is given", async () => {
    const { slow, clock } = counting({ after: 4700, run: () => writeLock(ctx, lock) })
    expect(await waitForLock(slow, 9000)).toEqual(lock)
    // 4.7 s: past the 4 s a start waited before, and no longer than the lock took.
    expect(clock.passed).toBe(4700)

    await clearLock(ctx, process.pid)
    {
      const { slow, clock } = counting()
      expect(await waitForLock(slow, 3000)).toBeNull()
      expect(clock.passed).toBe(3000)
    }
  })
})

/** How many servers of this home answer on the 20 ports a Cockpit may take from `first`. */
async function listenersFrom(first: number, token: string): Promise<number> {
  const answers = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      fetch(`http://127.0.0.1:${first + i}/api/config`, {
        signal: AbortSignal.timeout(1500),
        headers: { "x-qualitylayer-token": token },
      })
        .then(async (response) => (response.ok && (await response.json()).config ? 1 : 0))
        .catch(() => 0),
    ),
  )
  return answers.reduce<number>((sum, n) => sum + n, 0)
}

describe("starting the Cockpit", () => {
  let repo: TmpRepo
  beforeAll(ensureBuilt)
  beforeEach(async () => {
    repo = await tmpRepo()
  })
  afterEach(() => repo.cleanup())

  test("two callers at the same moment start one server and agree on it", async () => {
    let unrelated = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("unrelated service"),
    })
    while ((unrelated.port ?? 65535) > 65515) {
      unrelated.stop(true)
      unrelated = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => new Response("unrelated service"),
      })
    }
    repo.onCleanup(() => unrelated.stop(true))
    const port = unrelated.port
    if (port === undefined) throw new Error("The unrelated HTTP fixture has no TCP port")
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ cockpit: { port } }),
    )
    const [one, two] = await Promise.all([repo.run(["app", "ensure"]), repo.run(["app", "ensure"])])
    const lock = await readLock(realCtx({ env: { HOME: repo.home }, cwd: repo.home }))
    if (lock !== null) repo.onCleanup(() => process.kill(lock.pid, "SIGKILL"))

    expect(one.code, one.stdout + one.stderr).toBe(0)
    expect(two.code, two.stdout + two.stderr).toBe(0)
    expect(one.json.port).toBe(two.json.port)
    expect(one.json.pid).toBe(two.json.pid)
    expect(lock?.pid).toBe(one.json.pid as number)
    expect(await listenersFrom(port, lock?.token ?? "")).toBe(1)
  })
})
