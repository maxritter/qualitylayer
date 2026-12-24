import { expect, spyOn, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import * as processes from "../../src/core/run/processes.ts"
import {
  type NativeProcess,
  nativeProcess,
  OWNER_ENV,
  ownerHash,
  PROCESS_LIMITS,
} from "../../src/core/run/processes.ts"
import {
  cleanupOwned,
  identityState,
  ownedProcesses,
  processIdentity,
  signalOwned,
} from "../../src/core/run/registry.ts"
import { nativeProcessEvidence } from "../helpers/nativeProcessEvidence.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

async function followups(read: () => unknown) {
  const started = Date.now()
  const readings = []
  for (const pause of [0, 1, 5]) {
    if (pause) await Bun.sleep(pause)
    readings.push({
      afterMs: Date.now() - started,
      native: evidence(read),
    })
  }
  return readings
}

function evidence(read: () => unknown) {
  try {
    return { value: read() }
  } catch (cause) {
    return { error: String(cause) }
  }
}

async function preserveFailures(body: () => Promise<void>, teardown: () => Promise<void>) {
  const failures: unknown[] = []
  for (const step of [body, teardown]) {
    try {
      await step()
    } catch (cause) {
      failures.push(cause)
    }
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, failures.map(String).join("; "))
}

type Candidate = { pid: number; parent: number }

function familyCandidates(deadline: number) {
  if (Date.now() >= deadline) throw new Error("controlled family selector exceeded its time bound")
  const listed = Bun.spawnSync(["/bin/ps", "-axo", "pid=,ppid="], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: Math.max(1, deadline - Date.now()),
    maxBuffer: PROCESS_LIMITS.pids * 32,
  })
  if (
    Date.now() > deadline ||
    listed.exitCode !== 0 ||
    listed.stdout.byteLength > PROCESS_LIMITS.pids * 32
  )
    throw new Error("controlled family candidate listing failed or exceeded its bound")
  const lines = listed.stdout.toString().trim().split("\n")
  if (lines.length > PROCESS_LIMITS.pids)
    throw new Error("controlled family candidate count exceeds its bound")
  return lines.map((line): Candidate => {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
    if (!match) throw new Error("invalid controlled family candidate metadata")
    const pid = Number(match[1])
    const parent = Number(match[2])
    if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isSafeInteger(parent) || parent < 0)
      throw new Error("invalid controlled family candidate identity")
    return { pid, parent }
  })
}

// PID/PPID rows select candidates only; the real native reader and registry still prove ownership.
function familyCensus(
  root: NativeProcess,
  candidates: Candidate[],
  read: typeof nativeProcess = nativeProcess,
  deadline = Date.now() + PROCESS_LIMITS.scanMs,
): NativeProcess[] {
  const withinBound = () => {
    if (Date.now() > deadline) throw new Error("controlled family census exceeded its time bound")
  }
  withinBound()
  const current = read(root.pid, deadline)
  if (current === null) return []
  if (current.nativeStart !== root.nativeStart || current.uid !== root.uid)
    throw new Error("controlled family root identity changed")
  const children = new Map<number, Candidate[]>()
  if (candidates.length > PROCESS_LIMITS.pids)
    throw new Error("controlled family candidate count exceeds its bound")
  for (const candidate of candidates) {
    withinBound()
    const peers = children.get(candidate.parent) ?? []
    peers.push(candidate)
    children.set(candidate.parent, peers)
  }
  const rows = [current]
  const seen = new Set([current.pid])
  for (let index = 0; index < rows.length; index++) {
    const parent = rows[index]
    if (!parent) continue
    for (const candidate of children.get(parent.pid) ?? []) {
      withinBound()
      if (seen.has(candidate.pid)) continue
      seen.add(candidate.pid)
      const row = read(candidate.pid, deadline)
      if (row === null || row.parent !== parent.pid) continue
      const stillParent = read(parent.pid, deadline)
      if (stillParent?.nativeStart !== parent.nativeStart) continue
      rows.push(row)
    }
  }
  withinBound()
  return rows
}

test("controlled candidate selection never reads an unrelated protected PID", () => {
  const root: NativeProcess = {
    pid: 41,
    parent: 1,
    pgid: 41,
    uid: 501,
    nativeStart: "root-birth",
    processStart: "root-start",
    zombie: false,
  }
  const child = { ...root, pid: 42, parent: 41, nativeStart: "child-birth" }
  const candidates = [
    { pid: 41, parent: 1 },
    { pid: 42, parent: 41 },
    { pid: 43, parent: 7 },
  ]
  const reads: number[] = []
  const read = (pid: number) => {
    reads.push(pid)
    if (pid === 43) throw new Error("unrelated protected PID must not be read")
    return pid === root.pid ? root : child
  }
  expect(familyCensus(root, candidates, read)).toEqual([root, child])
  expect(reads).toEqual([41, 42, 41])
  const refused = new Error("native identity refused for selected child")
  expect(() =>
    familyCensus(root, candidates, (pid) => {
      if (pid === 42) throw refused
      return read(pid)
    }),
  ).toThrow(refused)
  expect(() =>
    familyCensus(root, candidates, () => ({ ...root, nativeStart: "replacement" })),
  ).toThrow("root identity changed")
})

test("native scan diagnostics retain an unreadable identity and preserve the primary and cleanup errors", async () => {
  const primary = new Error("native process identity unavailable for 42 (errno 1, bytes 0/136)")
  const cleanup = new Error("cleanup identity unavailable")
  let recorded = ""
  let finished = false
  let failure: unknown
  let reads = 0
  const later = await followups(() => {
    if (++reads < 3) throw primary
    return null
  })
  expect(later.map((reading) => reading.native)).toEqual([
    { error: String(primary) },
    { error: String(primary) },
    { value: null },
  ])
  try {
    await preserveFailures(
      async () => {
        recorded = JSON.stringify({
          error: String(primary),
          native: evidence(() => {
            throw primary
          }),
        })
        throw primary
      },
      async () => {
        finished = true
        throw cleanup
      },
    )
  } catch (cause) {
    failure = cause
  }
  expect(JSON.parse(recorded)).toEqual({
    error: String(primary),
    native: { error: String(primary) },
  })
  expect(finished).toBe(true)
  expect(failure).toBeInstanceOf(AggregateError)
  expect((failure as AggregateError).errors).toEqual([primary, cleanup])
  expect((failure as AggregateError).message).toContain(primary.message)
  expect((failure as AggregateError).message).toContain(cleanup.message)
})

test("passive PID diagnostics preserve native refusal even when process metadata also fails", async () => {
  const primary = new Error("native process identity unavailable (errno 1, bytes 0/136)")
  const inspect = spyOn(processes, "nativeProcess").mockImplementation(() => {
    throw primary
  })
  const ps = spyOn(Bun, "spawnSync").mockImplementation(() => {
    throw new Error("metadata unavailable")
  })
  try {
    const readings = await nativeProcessEvidence(process.pid)
    expect(readings).toHaveLength(3)
    for (const reading of readings) {
      expect(reading.native).toEqual({ error: String(primary) })
      expect(reading.alive).toEqual({ value: true })
      expect(reading.ps).toEqual({ error: "Error: metadata unavailable" })
    }
    expect(
      ps.mock.calls.every(
        ([args]) =>
          JSON.stringify(args) ===
          JSON.stringify([
            "/bin/ps",
            "-p",
            String(process.pid),
            "-o",
            "pid=,ppid=,uid=,ruid=,state=,comm=",
          ]),
      ),
    ).toBe(true)
  } finally {
    ps.mockRestore()
    inspect.mockRestore()
  }
})

// Darwin only: the rows come from libproc and `ps`, which Windows does not use (it asks its Jobs).
test.skipIf(process.platform !== "darwin")(
  "global discovery refuses a persistently unreadable live same-user row",
  () => {
    const row: processes.NativeProcess = {
      pid: 1000000,
      parent: 1,
      pgid: 1000000,
      uid: process.getuid?.() ?? 501,
      nativeStart: "controlled-live-birth",
      processStart: "controlled-live-start",
      zombie: false,
    }
    const census = spyOn(processes, "nativeProcesses").mockReturnValue([row])
    const inspect = spyOn(processes, "nativeProcess").mockReturnValue(row)
    const readOwner = spyOn(processes, "nativeOwnerHash").mockImplementation(() => {
      throw Object.assign(new Error("controlled unreadable live environment"), { code: "EINVAL" })
    })
    const signal = spyOn(process, "kill")
    try {
      expect(() => ownedProcesses(undefined, ownerHash("c".repeat(64)))).toThrow(
        "controlled unreadable live environment",
      )
      expect(readOwner).toHaveBeenCalledTimes(3)
      expect(signal).not.toHaveBeenCalled()
    } finally {
      signal.mockRestore()
      readOwner.mockRestore()
      inspect.mockRestore()
      census.mockRestore()
    }
  },
)

// Darwin only: it reads a process's birth and metadata through libproc.
test.skipIf(process.platform !== "darwin")(
  "passive PID evidence reads exact birth and restricted native metadata",
  async () => {
    const readings = await nativeProcessEvidence(process.pid)
    expect(readings).toHaveLength(3)
    const identity = nativeProcess(process.pid)
    for (const reading of readings) {
      expect(reading.native).toMatchObject({
        value: { pid: process.pid, nativeStart: identity?.nativeStart, uid: process.getuid?.() },
      })
      expect(reading.alive).toEqual({ value: true })
      expect(reading.ps).toMatchObject({ value: { code: 0, error: "" } })
      if (!("value" in reading.ps)) throw new Error(reading.ps.error)
      const [pid, , uid, ruid] = reading.ps.value.fields.split(/\s+/)
      expect([pid, uid, ruid]).toEqual([
        String(process.pid),
        String(process.geteuid?.()),
        String(process.getuid?.()),
      ])
    }
  },
)

// Darwin only: a process family and waitpid are POSIX, and the rows are libproc's.
test.skipIf(process.platform !== "darwin")(
  "controlled native family observations preserve refusals and prove cleanup after waitpid drain",
  async () => {
    const fixture = await tmpRepo()
    const python = Bun.which("python3")
    if (!python) throw new Error("missing native fixture interpreter")
    const hashSecret = randomBytes(32).toString("hex")
    const hash = ownerHash(hashSecret)
    const child = Bun.spawn(
      [
        python,
        "-c",
        `import os,time
fds=[os.open('/dev/null',os.O_RDONLY) for _ in range(1800)]
for batch in range(100):
 children=[]
 for i in range(8):
  pid=os.fork()
  if pid==0:
   if i==0:os.execv('/bin/ps',['ps','-p',str(os.getpid()),'-o','pid=,ppid=,uid=,ruid=,state=,comm='])
   time.sleep(.002);os._exit(0)
  children.append(pid)
 for pid in children:os.waitpid(pid,0)
 time.sleep(.002)
`,
      ],
      {
        cwd: fixture.repo,
        env: { ...fixture.env, [OWNER_ENV]: hashSecret },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      },
    )
    const identity = processIdentity(child.pid, "descendant", process.pid)
    const root = nativeProcess(child.pid)
    const selected = new Set<number>()
    const scoped = new Set<number>()
    const refusals: { pid: number; error: string }[] = []
    // This is a controlled family census; it does not qualify host-wide native discovery.
    const census = spyOn(processes, "nativeProcesses").mockImplementation(() => {
      if (!root) throw new Error("missing controlled family native root")
      scoped.clear()
      const deadline = Date.now() + PROCESS_LIMITS.scanMs
      return familyCensus(
        root,
        familyCandidates(deadline),
        (pid, nativeDeadline) => {
          if (selected.size >= PROCESS_LIMITS.pids)
            throw new Error("controlled family observed PID count exceeds its bound")
          selected.add(pid)
          scoped.add(pid)
          return nativeProcess(pid, nativeDeadline)
        },
        deadline,
      )
    })
    let finished = false
    void child.exited.then(() => {
      finished = true
    })
    let scans = 0
    let witnesses = 0
    let failed = false
    await preserveFailures(
      async () => {
        try {
          if (!identity?.nativeStart || root?.nativeStart !== identity.nativeStart)
            throw new Error("missing exact churn fixture identity")
          const deadline = Date.now() + 60_000
          while (!finished) {
            if (Date.now() > deadline) throw new Error("native churn fixture exceeded its bound")
            try {
              const found = ownedProcesses(undefined, hash)
              scans++
              witnesses += found.length
              for (const process of found) expect(process.ownerHash).toBe(hash)
            } catch (cause) {
              const denied = cause as { errno?: number; received?: number; attempts?: number }
              const pid = Number(
                /native process identity unavailable for (\d+)/.exec(String(cause))?.[1],
              )
              if (
                !Number.isSafeInteger(pid) ||
                !scoped.has(pid) ||
                denied.errno !== 1 ||
                denied.received !== 0 ||
                denied.attempts !== 3
              )
                throw cause
              if (refusals.length >= PROCESS_LIMITS.pids)
                throw new Error("controlled family refusal count exceeds its bound")
              refusals.push({ pid, error: String(cause) })
            }
            await Bun.sleep(0)
          }
          if (Date.now() > deadline) throw new Error("native churn fixture exceeded its bound")
          expect(await child.exited).toBe(0)
          expect(scans).toBeGreaterThan(1)
          expect(witnesses).toBeGreaterThan(0)
          expect(nativeProcess(child.pid)).toBeNull()
          // A denied read established no birth, so PID reuse cannot stand in for verified absence.
          for (const refusal of refusals) expect(nativeProcess(refusal.pid)).toBeNull()
          const cleanup = await cleanupOwned(undefined, [identity], undefined, hash)
          if (!cleanup.complete) throw new Error(JSON.stringify(cleanup))
          expect(cleanup).toMatchObject({
            complete: true,
            remaining: [],
            unverified: [],
            errors: [],
          })
          console.info(
            `controlled family drain: ${JSON.stringify({ scans, witnesses, refusals, selected: selected.size })}`,
          )
        } catch (cause) {
          failed = true
          const failedPid = Number(/for (\d+)/.exec(String(cause))?.[1])
          const failedFollowups = Number.isSafeInteger(failedPid)
            ? await nativeProcessEvidence(failedPid)
            : []
          const ledger = {
            error: String(cause),
            scans,
            witnesses,
            fixture: identity,
            state: evidence(() => (identity ? identityState(identity) : null)),
            native: evidence(() => nativeProcess(child.pid)),
            failedPid: Number.isSafeInteger(failedPid) ? failedPid : null,
            failedNative: evidence(() =>
              Number.isSafeInteger(failedPid) ? nativeProcess(failedPid) : null,
            ),
            failedFollowups,
            refusals,
            selected: [...selected],
          }
          console.error(`native scan failure ledger: ${JSON.stringify(ledger)}`)
          writeFileSync(join(fixture.root, "failure-ledger.json"), JSON.stringify(ledger, null, 2))
          throw cause
        }
      },
      async () => {
        if (identity && identityState(identity) === "live") signalOwned(identity, "SIGKILL")
        await child.exited
        expect(nativeProcess(child.pid)).toBeNull()
        if (failed) console.error(`retained native scan fixture: ${fixture.root}`)
        else fixture.cleanup()
      },
    ).finally(() => {
      census.mockRestore()
    })
  },
)
