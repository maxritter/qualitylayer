// A test's process and the processes it started. A server killed outright cannot end its own
// children (a headless browser drawing an artifact stays on for days), so the test that kills it ends
// them first. Only processes below `pid` are touched.

import { spawnSync } from "node:child_process"
import { readFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, sep } from "node:path"
import { type NativeProcess, nativeProcess } from "../../src/core/run/processes.ts"
import { windowsProcessBirth } from "../../src/core/run/windows.ts"

/** Every process below `pid`, deepest first; none on Windows (taskkill /T takes the tree). */
export function descendantsOf(pid: number, timeoutMs?: number): number[] {
  if (process.platform === "win32") return []
  const listed = spawnSync("ps", ["-axo", "pid=,ppid="], {
    encoding: "utf8",
    ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
  })
  if (timeoutMs !== undefined && (listed.error !== undefined || listed.status !== 0))
    throw new Error("The owned process tree could not be listed", { cause: listed.error })
  const children = new Map<number, number[]>()
  for (const line of listed.stdout.split("\n")) {
    const [child, parent] = line.trim().split(/\s+/).map(Number)
    if (child === undefined || parent === undefined || Number.isNaN(child)) continue
    children.set(parent, [...(children.get(parent) ?? []), child])
  }
  const out: number[] = []
  const walk = (parent: number) => {
    for (const child of children.get(parent) ?? []) {
      walk(child)
      out.push(child)
    }
  }
  walk(pid)
  return out
}

/** SIGKILL `pid` and everything below it, children first so none is left to a new parent. */
export function killTree(pid: number): void {
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" })
    return
  }
  const below = descendantsOf(pid)
  for (const target of [...below, pid])
    try {
      process.kill(target, "SIGKILL")
    } catch {
      // already gone
    }
}

type TreeLifecycle = {
  identity(pid: number): NativeProcess | null
  descendants(pid: number): number[]
  signal(pid: number): void
  alive(pid: number): boolean
}

const sameProcess = (left: NativeProcess, right: NativeProcess) =>
  left.pid === right.pid && left.uid === right.uid && left.nativeStart === right.nativeStart

type WindowsTreeLifecycle = {
  birth(pid: number): string | null
  terminate(pid: number, timeoutMs: number): { status: number | null; error?: Error }
  now(): number
}

export function* stopWindowsTree(
  pid: number,
  expectedParent: Pick<NativeProcess, "pid" | "nativeStart"> | null | undefined,
  control: WindowsTreeLifecycle = {
    birth: windowsProcessBirth,
    terminate: (target, timeoutMs) =>
      spawnSync("taskkill.exe", ["/PID", String(target), "/T", "/F"], {
        stdio: "ignore",
        timeout: timeoutMs,
      }),
    now: Date.now,
  },
): Generator<number, void> {
  const deadline = control.now() + 5000
  const birth = control.birth(pid)
  if (birth === null) return
  if (
    expectedParent !== undefined &&
    (expectedParent === null || expectedParent.pid !== pid || expectedParent.nativeStart !== birth)
  )
    throw new Error("The owned Windows parent identity no longer matches")
  const before = control.birth(pid)
  if (before === null) return
  if (before !== birth) throw new Error("The owned Windows parent changed before cleanup")
  const remaining = deadline - control.now()
  if (remaining <= 0) throw new Error("The owned Windows process cleanup deadline expired")
  // taskkill is the fixture's tree operation; birth checks do not make its PID lookup atomic.
  const result = control.terminate(pid, remaining)
  if (result.error !== undefined || result.status !== 0) {
    if (control.birth(pid) === null) return
    throw new Error(`The owned Windows process tree could not be stopped (exit ${result.status})`, {
      cause: result.error,
    })
  }
  for (;;) {
    const current = control.birth(pid)
    if (current === null || current !== birth) return
    const wait = deadline - control.now()
    if (wait <= 0) throw new Error("The owned Windows process did not exit")
    yield Math.min(10, wait)
  }
}

/** Stop executable members of the recorded tree; an unreaped zombie cannot write files. */
function* stopRecordedTree(
  pid: number,
  expectedParent?: NativeProcess | null,
  lifecycle?: TreeLifecycle,
): Generator<number, void> {
  if (process.platform === "win32" && lifecycle === undefined) {
    yield* stopWindowsTree(pid, expectedParent)
    return
  }
  const deadline = Date.now() + 20_000
  const control: TreeLifecycle = lifecycle ?? {
    identity: nativeProcess,
    descendants: (target) => descendantsOf(target, Math.max(1, deadline - Date.now())),
    signal: (target) => process.kill(target, "SIGKILL"),
    alive: isAlive,
  }
  const parent = control.identity(pid)
  // nativeProcess returns null for exited/zombie processes, and throws for a live unreadable one.
  if (parent === null) return
  if (
    expectedParent !== undefined &&
    (expectedParent === null || !sameProcess(expectedParent, parent))
  ) {
    throw new Error("The owned parent identity no longer matches")
  }
  const identities = new Map<number, NativeProcess>([[pid, parent]])
  const below = control.descendants(pid)
  if (below.length > 4096 || new Set(below).size !== below.length || below.includes(pid))
    throw new Error("The owned process tree is invalid or too large")
  for (const target of below) {
    if (Date.now() >= deadline) throw new Error("The owned process tree capture deadline expired")
    const identity = control.identity(target)
    if (identity !== null) identities.set(target, identity)
  }
  for (const identity of identities.values()) {
    if (Date.now() >= deadline) throw new Error("The owned process tree capture deadline expired")
    if (identity.pid === pid) continue
    const seen = new Set<number>([identity.pid])
    let ancestor = identity.parent
    while (ancestor !== pid) {
      if (seen.has(ancestor)) throw new Error("The owned process tree contains a cycle")
      seen.add(ancestor)
      const above = identities.get(ancestor)
      if (above === undefined) {
        // A census child can already be adopted by init when native identities are read. The
        // stale ancestry grants no signal authority: wait for this precise process to end.
        for (;;) {
          const current = control.identity(identity.pid)
          if (current === null || !sameProcess(identity, current)) break
          const wait = deadline - Date.now()
          if (wait <= 0) throw new Error("The descendant no longer belongs to the owned tree")
          yield Math.min(10, wait)
        }
        identities.delete(identity.pid)
        break
      }
      ancestor = above.parent
    }
  }
  const currentParent = control.identity(pid)
  if (currentParent !== null && !sameProcess(parent, currentParent))
    throw new Error("The owned parent changed during tree capture")
  if (currentParent === null) {
    // Revalidate after ancestry checks, which may have waited for an adopted child to exit.
    // An ended parent grants no signal authority; its remaining tree must also verifiably end.
    for (;;) {
      const survivors = [...identities.values()].filter((identity) => {
        const current = control.identity(identity.pid)
        return current !== null && sameProcess(identity, current)
      })
      if (survivors.length === 0) return
      const wait = deadline - Date.now()
      if (wait <= 0) throw new Error("The owned parent changed during tree capture")
      yield Math.min(10, wait)
    }
  }
  const remaining = [...below, pid].flatMap((target) => {
    const identity = identities.get(target)
    return identity === undefined ? [] : [identity]
  })
  for (const identity of remaining) {
    if (Date.now() >= deadline) throw new Error("The owned process tree stop deadline expired")
    const current = control.identity(identity.pid)
    if (current === null || !sameProcess(identity, current)) continue
    if (Date.now() >= deadline) throw new Error("The owned process tree stop deadline expired")
    try {
      control.signal(identity.pid)
    } catch (cause) {
      const after = control.identity(identity.pid)
      if (after !== null && sameProcess(identity, after)) throw cause
    }
  }
  for (;;) {
    const active = remaining.filter((identity) => {
      const current = control.identity(identity.pid)
      return current !== null && sameProcess(identity, current)
    })
    if (active.length === 0) return
    const wait = deadline - Date.now()
    if (wait <= 0) throw new Error("The owned process tree did not exit before fixture cleanup")
    yield Math.min(10, wait)
  }
}

/** Await the recorded tree's exit before deleting files its children may still write. */
export async function killTreeAndWait(
  pid: number,
  expectedParent?: NativeProcess | null,
  lifecycle?: TreeLifecycle,
): Promise<void> {
  for (const wait of stopRecordedTree(pid, expectedParent, lifecycle)) await Bun.sleep(wait)
}

/** tmpRepo's synchronous cleanup callbacks must finish before it removes their fixture. */
export function killTreeAndWaitSync(
  pid: number,
  expectedParent?: NativeProcess | null,
  lifecycle?: TreeLifecycle,
): void {
  for (const wait of stopRecordedTree(pid, expectedParent, lifecycle)) Bun.sleepSync(wait)
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/**
 * Processes whose command line names `folder` or whose working directory is inside it, and the
 * parent of each when it is a detached worker the test never held (a background review the binary
 * started). Not this process or its parent.
 */
export function processesNaming(folder: string): number[] {
  if (process.platform === "win32") return []
  const names = [folder]
  try {
    names.push(realpathSync(folder))
  } catch {
    // Already gone: only the spelled path can match.
  }
  const inside = (text: string) => names.some((n) => text === n || text.startsWith(`${n}${sep}`))
  const found = new Set<number>()
  const parents = new Map<number, number>()
  // The inventory's own `ps` and `lsof` start outside the folder: from inside it, they would count
  // themselves as processes left there.
  const outside = { encoding: "utf8" as const, cwd: tmpdir() }
  const listed = spawnSync("ps", ["-axo", "pid=,ppid=,command="], outside)
  for (const line of listed.stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (match === null) continue
    parents.set(Number(match[1]), Number(match[2]))
    if (names.some((n) => (match[3] as string).includes(n))) found.add(Number(match[1]))
  }
  // A worker that outlived the command naming the folder still has its working directory there.
  const cwds = spawnSync("lsof", ["-d", "cwd", "-Fpn"], outside)
  let current = 0
  for (const line of (cwds.stdout ?? "").split("\n")) {
    if (line.startsWith("p")) current = Number(line.slice(1))
    else if (line.startsWith("n") && inside(line.slice(1))) found.add(current)
  }
  const all = new Set(found)
  for (const pid of found) {
    const parent = parents.get(pid) ?? 0
    if (parent > 1) all.add(parent)
  }
  all.delete(process.pid)
  all.delete(process.ppid)
  return [...all]
}

/**
 * The Cockpit a fixture's HOME names in its lock, as a process id: the fixture's own `home/` below
 * `folder` (tmpRepo's layout), or `folder` itself when it is a HOME. A Cockpit a test's approval
 * started runs until it is told to end, so it is no process to wait for.
 */
function lockedCockpitIn(folder: string): number | undefined {
  for (const home of [join(folder, "home"), folder]) {
    try {
      const lock = JSON.parse(readFileSync(join(home, ".qualitylayer", "cockpit.lock"), "utf8"))
      if (Number.isInteger(lock?.pid) && lock.pid > 1) return lock.pid
    } catch {
      // No lock here, or one half written: another place, or nothing to end first.
    }
  }
  return undefined
}

/**
 * Let what a fixture started in `folder` finish, then end what has not within `seconds`, before the
 * folder is removed: a process still running there writes into it again or loops on a file that is
 * gone, for as long as the machine is up. The Cockpit the folder's HOME lock names is ended first,
 * once it is seen running in the folder: it never finishes by itself, so the wait would only run out.
 */
export async function settleProcessesIn(folder: string, seconds = 10): Promise<void> {
  const deadline = Date.now() + seconds * 1000
  let remaining = processesNaming(folder)
  const server = lockedCockpitIn(folder)
  if (server !== undefined && remaining.includes(server)) {
    try {
      await killTreeAndWait(server)
    } catch {
      killTree(server)
    }
    remaining = remaining.filter((pid) => pid !== server && isAlive(pid))
  }
  while (remaining.length > 0 && Date.now() < deadline) {
    await Bun.sleep(50)
    remaining = remaining.filter(isAlive)
  }
  for (const pid of remaining) killTree(pid)
}
