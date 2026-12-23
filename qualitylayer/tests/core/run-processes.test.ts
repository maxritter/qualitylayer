import { expect, spyOn, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as processes from "../../src/core/run/processes.ts"
import {
  darwinEnvironment,
  environmentOwnerHash,
  nativeProcess,
  nativeProcesses,
  OWNER_ENV,
  ownerHash,
  PROCESS_LIMITS,
  parseDarwinProcess,
  parseLinuxStat,
  processOwnerHash,
  readDarwinProcess,
} from "../../src/core/run/processes.ts"
import {
  cleanupOwned,
  identityState,
  ownedProcesses,
  processIdentity,
  signalOwned,
} from "../../src/core/run/registry.ts"

test("a denied native read recovers only after a full record or verified disappearance", () => {
  let calls = 0
  const pauses: number[] = []
  const recovered = readDarwinProcess(
    42,
    (bytes) => {
      if (++calls === 1) return { received: 0, errno: 1 }
      const view = new DataView(bytes.buffer)
      view.setUint32(12, 42, true)
      view.setUint32(20, 501, true)
      view.setBigUint64(120, 1791980441n, true)
      view.setBigUint64(128, 725329n, true)
      return { received: bytes.length, errno: 0 }
    },
    Date.now() + 1000,
    () => true,
    (ms) => pauses.push(ms),
  )
  expect(recovered).toMatchObject({ pid: 42, uid: 501, nativeStart: "darwin:1791980441:725329" })
  expect(calls).toBe(2)
  expect(pauses).toEqual([1])
  calls = 0
  expect(
    readDarwinProcess(
      42,
      () => ({ received: 0, errno: ++calls === 1 ? 1 : 3 }),
      Date.now() + 1000,
      () => true,
      () => {},
    ),
  ).toBeNull()
  expect(calls).toBe(2)
})

test("a persistent denied owned process remains unverified and cleanup cannot signal it", async () => {
  const domain = processIdentity(process.pid, "host")?.pidDomain
  if (!domain) throw new Error("missing native test domain")
  const identity = {
    pid: 1000000,
    nativeStart: "precise-original",
    processStart: "original",
    pidDomain: domain,
    knownBy: "descendant" as const,
    ownerHash: "a".repeat(64),
  }
  let reads = 0
  const inspect = spyOn(processes, "nativeProcess").mockImplementation((pid) =>
    readDarwinProcess(
      pid,
      () => {
        reads++
        return { received: 0, errno: 1 }
      },
      Date.now() + 1000,
      () => true,
      () => {},
    ),
  )
  const table = spyOn(processes, "nativeProcesses").mockReturnValue([])
  const kill = spyOn(process, "kill").mockImplementation((_pid, signal) => {
    if (signal !== 0) throw new Error("signalled an unreadable owned process")
    return true
  })
  try {
    expect(identityState(identity)).toBe("unverified")
    expect(reads).toBe(3)
    expect(signalOwned(identity, "SIGKILL")).toBe(false)
    const cleanup = await cleanupOwned(identity, [identity])
    expect(cleanup.complete).toBe(false)
    expect(cleanup.unverified).toContainEqual(identity)
    expect(kill.mock.calls.every((call) => call[1] === 0)).toBe(true)
    expect(identity.nativeStart).toBe("precise-original")
  } finally {
    kill.mockRestore()
    table.mockRestore()
    inspect.mockRestore()
  }
})

test("native read recovery refuses partial records and consumes the existing deadline", () => {
  let reads = 0
  const pause = () => {
    throw new Error("unexpected retry")
  }
  expect(() =>
    readDarwinProcess(
      42,
      () => {
        reads++
        return { received: 135, errno: 1 }
      },
      Date.now() + 1000,
      () => true,
      pause,
    ),
  ).toThrow("bytes 135/136")
  expect(reads).toBe(1)
  const clock = spyOn(Date, "now").mockReturnValue(100)
  try {
    expect(() =>
      readDarwinProcess(
        42,
        () => ({ received: 0, errno: 1 }),
        100,
        () => true,
        pause,
      ),
    ).toThrow("time bound")
    let failure: unknown
    try {
      readDarwinProcess(
        42,
        () => ({ received: 0, errno: 1 }),
        1000,
        () => true,
        () => {},
      )
    } catch (cause) {
      failure = cause
    }
    expect(failure).toMatchObject({ errno: 1, received: 0, attempts: 3 })
  } finally {
    clock.mockRestore()
  }
})

test("recovery after a denied read cannot authorize a known PID whose exact birth changed", () => {
  const domain = processIdentity(process.pid, "host")?.pidDomain
  if (!domain) throw new Error("missing native test domain")
  const identity = {
    pid: 1000000,
    nativeStart: "darwin:1791980441:725329",
    processStart: "original",
    pidDomain: domain,
    knownBy: "descendant" as const,
  }
  let reads = 0
  const inspect = spyOn(processes, "nativeProcess").mockImplementation((pid) =>
    readDarwinProcess(
      pid,
      (bytes) => {
        if (++reads === 1) return { received: 0, errno: 1 }
        const view = new DataView(bytes.buffer)
        view.setUint32(12, pid, true)
        view.setUint32(20, 501, true)
        view.setBigUint64(120, 1791980441n, true)
        view.setBigUint64(128, 725330n, true)
        return { received: bytes.length, errno: 0 }
      },
      Date.now() + 1000,
      () => true,
      () => {},
    ),
  )
  const kill = spyOn(process, "kill").mockImplementation((_pid, signal) => {
    if (signal !== 0) throw new Error("signalled a reused PID")
    return true
  })
  try {
    expect(identityState(identity)).toBe("dead")
    expect(reads).toBe(2)
    expect(signalOwned(identity, "SIGKILL")).toBe(false)
    expect(kill.mock.calls.every((call) => call[1] === 0)).toBe(true)
    expect(identity.nativeStart).toBe("darwin:1791980441:725329")
  } finally {
    kill.mockRestore()
    inspect.mockRestore()
  }
})

test("native process parsers retain start precision and ignore parentheses in Linux names", () => {
  const bytes = new Uint8Array(136)
  const view = new DataView(bytes.buffer)
  for (const [offset, value] of [
    [4, 2],
    [12, 42],
    [16, 21],
    [20, 501],
    [100, 42],
  ])
    view.setUint32(offset as number, value as number, true)
  view.setBigUint64(120, 1791840000n, true)
  view.setBigUint64(128, 987654n, true)
  expect(parseDarwinProcess(bytes)).toMatchObject({
    pid: 42,
    parent: 21,
    uid: 501,
    pgid: 42,
    nativeStart: "darwin:1791840000:987654",
    zombie: false,
  })
  view.setUint32(4, 5, true)
  expect(parseDarwinProcess(bytes).zombie).toBe(true)
  view.setUint32(4, 2, true)
  view.setUint32(0, 4, true)
  expect(parseDarwinProcess(bytes)).toMatchObject({ zombie: false, exiting: true })
  view.setUint32(0, 0x4010, true)
  expect(parseDarwinProcess(bytes)).toMatchObject({ zombie: false, exiting: false })
  expect(() => parseDarwinProcess(bytes.subarray(0, 135))).toThrow()
  expect(parseLinuxStat(`42 (a (strange) name)) S 21 42 ${"0 ".repeat(16)}123456 0 0`)).toEqual({
    pid: 42,
    parent: 21,
    pgid: 42,
    ticks: "123456",
    zombie: false,
  })
  expect(() => parseLinuxStat("42 (name) S 21 42")).toThrow()
})

test("environment discovery retries temporary native errors but protects live unreadable identities", () => {
  const row = {
    pid: 1000000,
    parent: 1,
    pgid: 1000000,
    uid: process.getuid?.() ?? 501,
    nativeStart: "precise-original",
    processStart: "original",
    zombie: false,
  }
  const hash = ownerHash("c".repeat(64))
  const inspect = spyOn(processes, "nativeProcess").mockReturnValue(row)
  const readOwner = spyOn(processes, "nativeOwnerHash")
  try {
    for (const code of ["EIO", "EINVAL", "EINTR"]) {
      readOwner.mockReset()
      readOwner
        .mockImplementationOnce(() => {
          throw Object.assign(new Error("native ownership environment unavailable"), { code })
        })
        .mockReturnValue(hash)
      expect(processOwnerHash(row.pid)).toBe(hash)
      expect(readOwner).toHaveBeenCalledTimes(2)
    }
    readOwner.mockReset().mockImplementation(() => {
      throw Object.assign(new Error("live environment unreadable"), { code: "EACCES" })
    })
    // Linux refuses a non-dumpable process's environment; QualityLayer's runs are always dumpable,
    // so there it is not ours (never reaped). Elsewhere an unreadable live identity still stops.
    if (process.platform === "linux") expect(processOwnerHash(row.pid)).toBeNull()
    else expect(() => processOwnerHash(row.pid)).toThrow("live environment unreadable")
    expect(readOwner).toHaveBeenCalledTimes(1)
    readOwner.mockReset().mockImplementation(() => {
      throw Object.assign(new Error("persistent EIO"), { code: "EIO" })
    })
    expect(() => processOwnerHash(row.pid)).toThrow("persistent EIO")
    expect(readOwner).toHaveBeenCalledTimes(3)
    readOwner.mockReset().mockReturnValue(hash)
    expect(() => processOwnerHash(row.pid, Date.now() - 1)).toThrow("time bound")
    expect(readOwner).not.toHaveBeenCalled()
  } finally {
    readOwner.mockRestore()
    inspect.mockRestore()
  }
})

test.skipIf(process.platform === "win32")(
  "cleanup retries an incomplete census within its existing kill deadline and requires a complete final scan",
  async () => {
    let now = 1000
    let scans = 0
    let persistent = false
    let failFinal = false
    const denied = new Error("native process identity unavailable for 36630 (errno 1, bytes 0/136)")
    const clock = spyOn(Date, "now").mockImplementation(() => now)
    const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {
      now += 50
    })
    const table = spyOn(processes, "nativeProcesses").mockImplementation(() => {
      scans++
      if (persistent || scans <= 3 || (failFinal && now >= 1150)) throw denied
      return []
    })
    const kill = spyOn(process, "kill").mockImplementation(() => {
      throw new Error("an unreadable census must not authorize a signal")
    })
    try {
      const recovered = await cleanupOwned(undefined, [], undefined, ownerHash("c".repeat(64)))
      expect(recovered).toMatchObject({ complete: true, remaining: [], unverified: [], errors: [] })
      expect(scans).toBe(4)
      expect(now).toBeLessThan(2000)
      scans = 0
      now = 1000
      failFinal = true
      const finalDenied = await cleanupOwned(undefined, [], undefined, ownerHash("c".repeat(64)))
      expect(finalDenied.complete).toBe(false)
      expect(finalDenied.errors).toEqual([String(denied)])
      scans = 0
      now = 1000
      failFinal = false
      persistent = true
      const refused = await cleanupOwned(undefined, [], undefined, ownerHash("c".repeat(64)))
      expect(refused).toMatchObject({ complete: false, remaining: [], unverified: [] })
      expect(refused.errors).toEqual([String(denied)])
      expect(now).toBe(2000)
      expect(scans).toBe(21)
      expect(kill).not.toHaveBeenCalled()
    } finally {
      kill.mockRestore()
      table.mockRestore()
      sleep.mockRestore()
      clock.mockRestore()
    }
  },
)

test.skipIf(process.platform === "win32")(
  "cleanup revalidates a transient final census within its existing kill deadline",
  async () => {
    let now = 1000
    let deniedAt: number | undefined
    let finalSuccessfulReadAt = 0
    const denied = new Error("native process identity unavailable for final census")
    const clock = spyOn(Date, "now").mockImplementation(() => now)
    const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {
      now += 50
    })
    const table = spyOn(processes, "nativeProcesses").mockImplementation(() => {
      if (now === 1050) {
        deniedAt = now
        throw denied
      }
      finalSuccessfulReadAt = now
      return []
    })
    const kill = spyOn(process, "kill").mockImplementation(() => {
      throw new Error("an unreadable census must not authorize a signal")
    })
    try {
      const result = await cleanupOwned(undefined, [], undefined, ownerHash("c".repeat(64)))
      expect(deniedAt).toBe(1050)
      expect(result).toMatchObject({ complete: true, remaining: [], unverified: [], errors: [] })
      expect(finalSuccessfulReadAt).toBeGreaterThan(deniedAt as number)
      expect(now).toBeLessThan(2000)
      expect(kill).not.toHaveBeenCalled()
    } finally {
      kill.mockRestore()
      table.mockRestore()
      sleep.mockRestore()
      clock.mockRestore()
    }
  },
)

test.skipIf(process.platform === "win32")(
  "cleanup keeps a failed final census incomplete when its existing deadline is exhausted",
  async () => {
    let now = 1000
    const denied = new Error("native process identity unavailable at the final deadline")
    const clock = spyOn(Date, "now").mockImplementation(() => now)
    const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {
      now += 50
    })
    const table = spyOn(processes, "nativeProcesses").mockImplementation(() => {
      if (now > 1000) {
        now = 2000
        throw denied
      }
      return []
    })
    const kill = spyOn(process, "kill").mockImplementation(() => {
      throw new Error("an exhausted census must not authorize a signal")
    })
    try {
      const result = await cleanupOwned(undefined, [], undefined, ownerHash("c".repeat(64)))
      expect(result).toMatchObject({ complete: false, remaining: [], unverified: [] })
      expect(result.errors).toEqual([String(denied)])
      expect(now).toBe(2000)
      expect(kill).not.toHaveBeenCalled()
    } finally {
      kill.mockRestore()
      table.mockRestore()
      sleep.mockRestore()
      clock.mockRestore()
    }
  },
)

test.skipIf(process.platform === "win32")(
  "a post-kill census discovers an owned process and verifies its cleanup before completion",
  async () => {
    let now = 1000
    let live = true
    let discoveredAt = 0
    let killedAt = 0
    let finalReadAt = 0
    const hash = ownerHash("c".repeat(64))
    const row = {
      pid: 1000000,
      parent: 1,
      pgid: 1000000,
      uid: process.getuid?.() ?? 501,
      nativeStart: "post-kill-owner",
      processStart: "post-kill-owner",
      zombie: false,
    }
    const clock = spyOn(Date, "now").mockImplementation(() => now)
    const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {
      now += 50
    })
    const table = spyOn(processes, "nativeProcesses").mockImplementation(() => {
      if (now === 1000) return []
      if (live) {
        discoveredAt = now
        return [row]
      }
      finalReadAt = now
      return []
    })
    const inspect = spyOn(processes, "nativeProcess").mockImplementation((pid) => {
      expect(pid).toBe(row.pid)
      return live ? row : null
    })
    const marker = spyOn(processes, "nativeOwnerHash").mockReturnValue(hash)
    const kill = spyOn(process, "kill").mockImplementation((pid, signal) => {
      expect(pid).toBe(row.pid)
      if (signal === 0) {
        if (!live) throw Object.assign(new Error("process is gone"), { code: "ESRCH" })
        return true
      }
      expect(signal).toBe("SIGKILL")
      expect(discoveredAt).toBeGreaterThan(1000)
      expect(marker).toHaveBeenCalledWith(row.pid)
      killedAt = now
      live = false
      return true
    })
    try {
      const result = await cleanupOwned(undefined, [], undefined, hash)
      expect(result).toMatchObject({ complete: true, remaining: [], unverified: [], errors: [] })
      expect(killedAt).toBeGreaterThanOrEqual(discoveredAt)
      expect(finalReadAt).toBeGreaterThan(killedAt)
      expect(live).toBe(false)
      expect(now).toBeLessThan(2000)
      expect(kill.mock.calls.filter((call) => call[1] !== 0)).toEqual([[row.pid, "SIGKILL"]])
    } finally {
      kill.mockRestore()
      marker.mockRestore()
      inspect.mockRestore()
      table.mockRestore()
      sleep.mockRestore()
      clock.mockRestore()
    }
  },
)

test("persistent live environment failure keeps cleanup incomplete without signalling", async () => {
  const row = {
    pid: 1000000,
    parent: 1,
    pgid: 1000000,
    uid: process.getuid?.() ?? 501,
    nativeStart: "original",
    processStart: "original",
    zombie: false,
  }
  const table = spyOn(processes, "nativeProcesses").mockReturnValue([row])
  const inspect = spyOn(processes, "nativeProcess").mockReturnValue(row)
  const readOwner = spyOn(processes, "nativeOwnerHash").mockImplementation(() => {
    throw Object.assign(new Error("persistent live environment unreadable"), { code: "EIO" })
  })
  const kill = spyOn(process, "kill").mockImplementation((_pid, signal) => {
    if (signal !== 0) throw new Error("attempted to signal an unreadable process")
    return true
  })
  try {
    const result = await cleanupOwned(undefined, [], undefined, ownerHash("c".repeat(64)))
    expect(result).toMatchObject({ complete: false, remaining: [], unverified: [] })
    expect(result.errors).toEqual(["Error: persistent live environment unreadable"])
    expect(kill).not.toHaveBeenCalled()
  } finally {
    kill.mockRestore()
    readOwner.mockRestore()
    inspect.mockRestore()
    table.mockRestore()
  }
})

test("an unavailable native identity with syscall diagnostics remains unverified and cannot authorize a signal", () => {
  const actualDomain = processIdentity(process.pid, "host")?.pidDomain
  if (!actualDomain) throw new Error("missing native test process domain")
  const cause = Object.assign(
    new Error("native process identity unavailable (errno 1, bytes 0/136)"),
    { errno: 1, received: 0 },
  )
  const inspect = spyOn(processes, "nativeProcess").mockImplementation(() => {
    throw cause
  })
  const kill = spyOn(process, "kill").mockImplementation((_pid, signal) => {
    if (signal !== 0) throw new Error("signalled an unreadable identity")
    return true
  })
  try {
    const identity = {
      pid: 1000000,
      processStart: "original",
      nativeStart: "precise-original",
      pidDomain: actualDomain,
      knownBy: "host" as const,
    }
    expect(identityState(identity)).toBe("unverified")
    expect(signalOwned(identity, "SIGKILL")).toBe(false)
    expect(kill.mock.calls.every((call) => call[1] === 0)).toBe(true)
    expect(cause).toMatchObject({ errno: 1, received: 0 })
  } finally {
    kill.mockRestore()
    inspect.mockRestore()
  }
})

test("marker reads consume the ownership scan deadline before any signal", () => {
  const row = {
    pid: 1000000,
    parent: 1,
    pgid: 1000000,
    uid: process.getuid?.() ?? 501,
    nativeStart: "original",
    processStart: "original",
    zombie: false,
  }
  let now = 0
  const clock = spyOn(Date, "now").mockImplementation(() => now)
  const table = spyOn(processes, "nativeProcesses").mockReturnValue([row])
  const inspect = spyOn(processes, "nativeProcess").mockReturnValue(row)
  const readOwner = spyOn(processes, "nativeOwnerHash").mockImplementation(() => {
    now += PROCESS_LIMITS.scanMs + 1
    return ownerHash("c".repeat(64))
  })
  const kill = spyOn(process, "kill").mockImplementation(() => {
    throw new Error("scan attempted to signal")
  })
  try {
    expect(() => ownedProcesses(undefined, ownerHash("c".repeat(64)))).toThrow("time bound")
    expect(readOwner).toHaveBeenCalledTimes(1)
    expect(kill).not.toHaveBeenCalled()
  } finally {
    kill.mockRestore()
    readOwner.mockRestore()
    inspect.mockRestore()
    table.mockRestore()
    clock.mockRestore()
  }
})

test("native environment discovery drops vanished or reused snapshots without trusting their marker", () => {
  const row = {
    pid: 1000000,
    parent: 1,
    pgid: 1000000,
    uid: process.getuid?.() ?? 501,
    nativeStart: "original",
    processStart: "original",
    zombie: false,
  }
  const inspect = spyOn(processes, "nativeProcess")
  const readOwner = spyOn(processes, "nativeOwnerHash")
  try {
    for (const changed of [
      null,
      { ...row, nativeStart: "reused" },
      { ...row, uid: row.uid + 1 },
      { ...row, exiting: true },
      { ...row, zombie: true },
    ]) {
      inspect.mockReset().mockReturnValueOnce(row).mockReturnValue(changed)
      readOwner.mockReset().mockImplementation(() => {
        throw Object.assign(new Error("racing exit"), { code: "EIO" })
      })
      expect(processOwnerHash(row.pid)).toBeNull()
      expect(readOwner).toHaveBeenCalledTimes(1)
      inspect.mockReset().mockReturnValueOnce(row).mockReturnValue(changed)
      readOwner.mockReset().mockReturnValue(ownerHash("c".repeat(64)))
      expect(processOwnerHash(row.pid)).toBeNull()
      expect(readOwner).toHaveBeenCalledTimes(1)
    }
    inspect.mockReset().mockReturnValue(null)
    readOwner.mockReset()
    expect(processOwnerHash(row.pid)).toBeNull()
    expect(readOwner).not.toHaveBeenCalled()
    for (const gone of [
      { ...row, uid: row.uid + 1 },
      { ...row, exiting: true },
      { ...row, zombie: true },
    ]) {
      inspect.mockReset().mockReturnValue(gone)
      readOwner.mockReset()
      expect(processOwnerHash(row.pid)).toBeNull()
      expect(readOwner).not.toHaveBeenCalled()
    }
  } finally {
    readOwner.mockRestore()
    inspect.mockRestore()
  }
})

test.skipIf(process.platform === "win32")(
  "deep reversed ancestry stops at its roster and time bounds before signalling",
  () => {
    const self = processIdentity(process.pid, "host")
    if (!self) throw new Error("missing native test identity")
    const root = {
      pid: 1000000,
      parent: 1,
      pgid: 1000000,
      uid: process.getuid?.() ?? 0,
      nativeStart: "root",
      processStart: "synthetic",
      zombie: false,
    }
    const lead = {
      pid: root.pid,
      pgid: root.pid,
      nativeStart: root.nativeStart,
      processStart: root.processStart,
      pidDomain: self.pidDomain,
      knownBy: "lead" as const,
    }
    const rows = [
      root,
      ...Array.from({ length: PROCESS_LIMITS.owned + 1 }, (_, i) => ({
        ...root,
        pid: root.pid + i + 1,
        parent: root.pid + i,
        nativeStart: `child-${i}`,
      })),
    ].reverse()
    const byPid = new Map(rows.map((row) => [row.pid, row]))
    let now = 0
    let advance = false
    let reads = 0
    const clock = spyOn(Date, "now").mockImplementation(() => now)
    const table = spyOn(processes, "nativeProcesses").mockImplementation(() => rows)
    const inspect = spyOn(processes, "nativeProcess").mockImplementation((pid) => {
      reads++
      if (advance) now += 1000
      return byPid.get(pid) ?? null
    })
    const kill = spyOn(process, "kill").mockImplementation((_pid, signal) => {
      if (signal !== 0) throw new Error("a discovery test attempted to signal a process")
      return true
    })
    try {
      expect(() => ownedProcesses(lead)).toThrow("roster exceeds its bound")
      expect(reads).toBeLessThanOrEqual(1 + 2 * (PROCESS_LIMITS.owned - 1))
      reads = 0
      advance = true
      expect(() => ownedProcesses(lead)).toThrow("time bound")
      expect(reads).toBeLessThanOrEqual(5)
    } finally {
      kill.mockRestore()
      inspect.mockRestore()
      table.mockRestore()
      clock.mockRestore()
    }
  },
)

test("ownership proof comes from an exact environment entry, never an argv substring", () => {
  const secret = "a".repeat(64)
  const args = Buffer.concat([
    Buffer.from([2, 0, 0, 0]),
    Buffer.from(`/bin/program\0\0/bin/program\0${OWNER_ENV}=${secret}\0OTHER=value\0`),
  ])
  expect(environmentOwnerHash(darwinEnvironment(args))).toBeNull()
  const marked = Buffer.concat([args, Buffer.from(`${OWNER_ENV}=${secret}\0`)])
  expect(environmentOwnerHash(darwinEnvironment(marked))).toBe(ownerHash(secret))
  expect(environmentOwnerHash(Buffer.from(`PREFIX_${OWNER_ENV}=${secret}\0`))).toBeNull()
  expect(() => environmentOwnerHash(Buffer.from(`${OWNER_ENV}=bad\0`))).toThrow()
  expect(() =>
    environmentOwnerHash(Buffer.from(`${OWNER_ENV}=${secret}\0${OWNER_ENV}=${secret}\0`)),
  ).toThrow()
  expect(() => darwinEnvironment(Buffer.from([1, 0, 0, 0]))).toThrow()
  expect(() => environmentOwnerHash(new Uint8Array(PROCESS_LIMITS.argumentBytes + 1))).toThrow(
    "bound",
  )
  expect(() => darwinEnvironment(new Uint8Array(PROCESS_LIMITS.argumentBytes + 1))).toThrow("bound")
  expect(PROCESS_LIMITS).toMatchObject({ pids: 32768, owned: 4096, scanMs: 2000 })
})

test.skipIf(process.platform === "win32")(
  "unrelated malformed and duplicate owners cannot block public cleanup of a verified run",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "ql-malformed-owner-"))
    const secret = randomBytes(32).toString("hex")
    const spawn = (owner: string) =>
      Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
        env: { HOME: home, PATH: "/usr/bin:/bin", [OWNER_ENV]: owner },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      })
    const python = Bun.which("python3")
    if (!python) throw new Error("missing synthetic interpreter")
    const unrelated = spawn("malformed")
    const other = randomBytes(32).toString("hex")
    const duplicateSource = `import ctypes,os\nlibc=ctypes.CDLL(None)\nargs=[os.fsencode(${JSON.stringify(process.execPath)}),b'-e',b'setInterval(()=>{},1000)',None]\nenv=[os.fsencode(${JSON.stringify(`HOME=${home}`)}),b'PATH=/usr/bin:/bin',b'${OWNER_ENV}=${other}',b'${OWNER_ENV}=${other}',None]\nlibc.execve(args[0],(ctypes.c_char_p*len(args))(*args),(ctypes.c_char_p*len(env))(*env))\nraise RuntimeError('fixture exec failed')`
    const duplicate = Bun.spawn([python, "-c", duplicateSource], {
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    const target = spawn(secret)
    const unrelatedIdentity = processIdentity(unrelated.pid, "descendant")
    const duplicateIdentity = processIdentity(duplicate.pid, "descendant")
    const targetIdentity = processIdentity(target.pid, "descendant")
    try {
      if (!unrelatedIdentity || !duplicateIdentity || !targetIdentity)
        throw new Error("missing fixture identity")
      const deadline = Date.now() + 20_000
      while (processOwnerHash(target.pid) !== ownerHash(secret)) {
        if (Date.now() >= deadline) throw new Error("owned fixture did not exec")
        await Bun.sleep(10)
      }
      for (const child of [unrelated, duplicate]) {
        while (true) {
          try {
            processOwnerHash(child.pid)
          } catch (cause) {
            if (String(cause).includes("invalid run ownership environment")) break
            throw cause
          }
          if (Date.now() >= deadline) throw new Error("unrelated fixture did not exec")
          await Bun.sleep(10)
        }
      }
      expect(() => processOwnerHash(unrelated.pid)).toThrow("invalid run ownership environment")
      expect(() => processOwnerHash(duplicate.pid)).toThrow("invalid run ownership environment")
      const cleanup = await cleanupOwned(undefined, [targetIdentity], undefined, ownerHash(secret))
      expect(cleanup).toMatchObject({ complete: true, remaining: [], unverified: [], errors: [] })
      await target.exited
      expect(identityState(targetIdentity)).toBe("dead")
      expect(identityState(unrelatedIdentity)).toBe("live")
      expect(identityState(duplicateIdentity)).toBe("live")
    } finally {
      for (const identity of [targetIdentity, unrelatedIdentity, duplicateIdentity])
        if (identity && identityState(identity) === "live") signalOwned(identity, "SIGKILL")
      await Promise.all([target.exited, unrelated.exited, duplicate.exited])
      rmSync(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(process.platform === "win32")(
  "ambiguous environments containing the target marker remain fail closed in either order",
  async () => {
    const secret = randomBytes(32).toString("hex")
    const hash = ownerHash(secret)
    const row = {
      pid: 1000000,
      parent: 1,
      pgid: 1000000,
      uid: process.getuid?.() ?? 501,
      nativeStart: "original",
      processStart: "original",
      zombie: false,
    }
    const table = spyOn(processes, "nativeProcesses").mockReturnValue([row])
    const inspect = spyOn(processes, "nativeProcess").mockReturnValue(row)
    const readOwner = spyOn(processes, "nativeOwnerHash")
    const kill = spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ambiguous ownership must never signal")
    })
    try {
      for (const values of [
        ["bad", secret],
        [secret, "bad"],
        [secret, secret],
      ]) {
        readOwner.mockImplementation(() =>
          environmentOwnerHash(
            Buffer.from(values.map((value) => `${OWNER_ENV}=${value}\0`).join("")),
          ),
        )
        expect(() => ownedProcesses(undefined, hash)).toThrow("invalid run ownership environment")
        const result = await cleanupOwned(undefined, [], undefined, hash)
        expect(result).toMatchObject({ complete: false, remaining: [], unverified: [] })
        expect(result.errors).toEqual(["Error: invalid run ownership environment"])
        expect(JSON.stringify(result)).not.toContain(secret)
        try {
          processOwnerHash(row.pid)
        } catch (cause) {
          expect(JSON.stringify(cause)).not.toContain(secret)
        }
      }
      expect(kill).not.toHaveBeenCalled()
    } finally {
      kill.mockRestore()
      readOwner.mockRestore()
      inspect.mockRestore()
      table.mockRestore()
    }
  },
)

test.skipIf(process.platform === "win32")(
  "recorded ancestry survives exec environment erasure while inherited-only signals fail closed",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "ql-native-ancestry-"))
    const ready = join(home, "ready")
    const go = join(home, "go")
    const python = Bun.which("python3")
    if (!python) throw new Error("missing synthetic interpreter")
    const secret = randomBytes(32).toString("hex")
    const source = `import os,time,sys\nfrom pathlib import Path\nPath(${JSON.stringify(ready)}).touch()\nwhile not Path(${JSON.stringify(go)}).exists():time.sleep(.01)\nos.execve(sys.executable,[sys.executable,'-c','import time;time.sleep(30)'],{'HOME':${JSON.stringify(home)},'PATH':'/usr/bin:/bin'})`
    const child = Bun.spawn([python, "-c", source], {
      env: { HOME: home, PATH: "/usr/bin:/bin", [OWNER_ENV]: secret },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    const identity = processIdentity(child.pid, "descendant", process.pid)
    try {
      if (!identity?.nativeStart) throw new Error("missing native ancestry witness")
      const deadline = Date.now() + 20_000
      while (!existsSync(ready)) {
        if (Date.now() > deadline) throw new Error("synthetic exec did not become ready")
        await Bun.sleep(10)
      }
      expect(processOwnerHash(child.pid)).toBe(ownerHash(secret))
      writeFileSync(go, "go")
      while (processOwnerHash(child.pid) !== null) {
        if (Date.now() > deadline) throw new Error("synthetic exec did not erase the marker")
        await Bun.sleep(10)
      }
      const inherited = { ...identity, knownBy: "inherited" as const, ownerHash: ownerHash(secret) }
      expect(identityState(inherited)).toBe("unverified")
      expect(signalOwned(inherited, "SIGKILL")).toBe(false)
      expect(identityState(identity)).toBe("live")
      expect(signalOwned(identity, "SIGTERM")).toBe(true)
    } finally {
      if (identity && identityState(identity) === "live") signalOwned(identity, "SIGKILL")
      await child.exited
      expect(nativeProcess(child.pid)).toBeNull()
      rmSync(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(process.platform === "win32")(
  "native marker and exact process identity gate every inherited signal",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "ql-native-owner-"))
    const secret = randomBytes(32).toString("hex")
    const child = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
      env: { HOME: home, PATH: "/usr/bin:/bin", [OWNER_ENV]: secret },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    const identity = processIdentity(child.pid, "descendant")
    try {
      if (!identity?.nativeStart) throw new Error("missing native child identity")
      expect(
        nativeProcesses().some(
          (row) => row.nativeStart === identity.nativeStart && row.pid === child.pid,
        ),
      ).toBe(true)
      expect(processOwnerHash(child.pid)).toBe(ownerHash(secret))
      const inherited = { ...identity, knownBy: "inherited" as const, ownerHash: ownerHash(secret) }
      expect(identityState(inherited)).toBe("live")
      expect(
        signalOwned({ ...inherited, nativeStart: "reused within the same second" }, "SIGKILL"),
      ).toBe(false)
      expect(signalOwned({ ...inherited, processStart: "reused pid" }, "SIGKILL")).toBe(false)
      expect(signalOwned({ ...inherited, ownerHash: ownerHash("b".repeat(64)) }, "SIGKILL")).toBe(
        false,
      )
      expect(signalOwned({ ...inherited, ownerHash: undefined }, "SIGKILL")).toBe(false)
      expect(identityState(inherited)).toBe("live")
    } finally {
      if (identity && identityState(identity) === "live") signalOwned(identity, "SIGKILL")
      await child.exited
      expect(nativeProcess(child.pid)).toBeNull()
      rmSync(home, { recursive: true, force: true })
    }
  },
)
