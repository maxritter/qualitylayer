import { createHash, randomBytes, randomUUID } from "node:crypto"
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { isAbsolute, join, resolve } from "node:path"
import { ownerOnlyFile, windowsUserSid } from "../platform.ts"
import type { HostRecord, LaunchRecord, ProcessIdentity, RunRecord } from "./contracts.ts"
import { validSize } from "./protocol.ts"
import { replaceRunRecord } from "./record-rename.ts"
import { readRun, updateRun } from "./registry.ts"
import { recordLock, tryAcquireLockFile } from "./registry-lock.ts"
import { identityState, processIdentity } from "./registry-ownership.ts"
import { noteTyped } from "./typed-by-app.ts"
import { protectWindowsObject } from "./windows.ts"

export { recordLock, tryAcquireLockFile }

export const RUN_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/

export function privateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const st = lstatSync(path)
  if (!st.isDirectory() || st.isSymbolicLink() || (process.getuid && st.uid !== process.getuid()))
    throw new Error(`unsafe run directory: ${path}`)
  if (process.platform === "win32") {
    ownerOnlyFile(path)
    protectWindowsObject(path, true)
  }
  chmodSync(path, 0o700)
}

export function runDir(home: string, run: string): string {
  if (!RUN_ID.test(run)) throw new Error("invalid run id")
  return join(home, "runs", run)
}

export function writePrivate(path: string, value: unknown): void {
  if (existsSync(path) && lstatSync(path).isSymbolicLink())
    throw new Error(`unsafe run file: ${path}`)
  const temporary = `${path}.${randomUUID()}.tmp`
  const fd = openSync(temporary, "wx", 0o600)
  try {
    try {
      if (process.platform === "win32") protectWindowsObject(temporary)
      writeFileSync(fd, JSON.stringify(value))
    } finally {
      closeSync(fd)
    }
    replaceRunRecord(temporary, path)
  } catch (cause) {
    rmSync(temporary, { force: true })
    throw cause
  }
}

export function readJson<T>(path: string): T | null {
  try {
    if (lstatSync(path).isSymbolicLink()) return null
    return JSON.parse(readFileSync(path, "utf8")) as T
  } catch {
    return null
  }
}

let starterIdentity: ProcessIdentity | undefined

export function launchOwner(generation: number): NonNullable<RunRecord["launchOwner"]> {
  starterIdentity ??= processIdentity(process.pid, "host") ?? undefined
  if (!starterIdentity) throw new Error("Cannot verify this launch transaction's process identity")
  return { generation, identity: starterIdentity, phase: "preparing" }
}

function sameIdentity(a: ProcessIdentity, b: ProcessIdentity): boolean {
  return (
    a.pid === b.pid &&
    a.processStart === b.processStart &&
    a.pidDomain === b.pidDomain &&
    a.nativeStart === b.nativeStart
  )
}

export function setLaunchPhase(
  home: string,
  id: string,
  generation: number,
  phase: NonNullable<RunRecord["launchOwner"]>["phase"],
): RunRecord {
  return updateRun(home, id, generation, (run) => {
    const owner = launchOwner(generation)
    const previous = run.launchOwner
    if (previous && previous.generation !== generation)
      throw new Error("Stale launch owner generation")
    if (
      previous &&
      !sameIdentity(previous.identity, owner.identity) &&
      identityState(previous.identity) !== "dead"
    )
      throw new Error("Another live or unverified process owns this launch transaction")
    return { launchOwner: { ...owner, phase } }
  })
}

export function withRunRecord<T>(
  home: string,
  id: string,
  generation: number,
  action: (run: Readonly<RunRecord>) => T,
): T {
  return recordLock(join(runDir(home, id), ".record.lock"), () => {
    const run = readRun(home, id)
    if (!run || run.generation !== generation) throw new Error("stale or missing run generation")
    return action(run)
  })
}

function validateLaunch(launch: LaunchRecord): void {
  const validArgv =
    Array.isArray(launch.argv) &&
    launch.argv.length > 0 &&
    isAbsolute(launch.argv[0] ?? "") &&
    launch.argv.every((v) => typeof v === "string" && !v.includes("\0"))
  const validCwdAndEnv =
    typeof launch.cwd === "string" &&
    isAbsolute(launch.cwd) &&
    Boolean(launch.env) &&
    Object.values(launch.env).every((v) => typeof v === "string" && !v.includes("\0"))
  if (!validArgv || !validCwdAndEnv || !launch.colors || !validSize(launch.cols, launch.rows))
    throw new Error("invalid launch record")
  for (const color of [launch.colors.fg, launch.colors.bg, launch.colors.cursor])
    if (!Number.isInteger(color) || color < 0 || color > 0xffffff)
      throw new Error("invalid terminal color")
}

export function writeLaunch(home: string, id: string, launch: LaunchRecord): void {
  validateLaunch(launch)
  privateDir(runDir(home, id))
  // The prompt is one of the arguments, whichever is not a flag.
  noteTyped(
    home,
    id,
    launch.argv.slice(1).filter((arg) => /\s/.test(arg) || !arg.startsWith("-")),
  )
  writePrivate(join(runDir(home, id), "launch.json"), launch)
}

export function readLaunch(home: string, id: string): LaunchRecord {
  const launch = readJson<LaunchRecord>(join(runDir(home, id), "launch.json"))
  if (!launch) throw new Error("missing launch record")
  validateLaunch(launch)
  return launch
}

export function readHost(home: string, id: string): HostRecord | null {
  return readJson<HostRecord>(join(runDir(home, id), "host.json"))
}

export function writeHost(home: string, id: string, host: HostRecord): void {
  writePrivate(join(runDir(home, id), "host.json"), host)
}

export function readToken(home: string, id: string): string {
  const path = join(runDir(home, id), "token")
  if (lstatSync(path).isSymbolicLink()) throw new Error("unsafe run token")
  return readFileSync(path, "utf8").trim()
}

export function socketPath(home: string, id: string): string {
  if (process.platform === "win32") {
    const generation = readRun(home, id)?.generation ?? 1
    const hash = createHash("sha256")
      .update(JSON.stringify([windowsUserSid(), resolve(home).toLowerCase(), id, generation]))
      .digest("hex")
    return `\\\\.\\pipe\\qualitylayer-${hash}`
  }
  const dir = join("/tmp", `ql-runs-${process.getuid?.() ?? "user"}`)
  privateDir(dir)
  const hash = createHash("sha256").update(resolve(home)).update(id).digest("hex").slice(0, 24)
  const path = join(dir, `${hash}.sock`)
  if (Buffer.byteLength(path) > 103) throw new Error("run socket path exceeds platform limit")
  return path
}

export function writeToken(home: string, id: string): string {
  const token = randomBytes(32).toString("hex")
  const path = join(runDir(home, id), "token")
  if (existsSync(path)) rmSync(path)
  const fd = openSync(path, "wx", 0o600)
  try {
    ownerOnlyFile(path)
    writeFileSync(fd, token)
  } finally {
    closeSync(fd)
  }
  return token
}
