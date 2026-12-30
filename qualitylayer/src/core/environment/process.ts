// One process of a task's environment: started in a group of its own with its output in a file, found
// again by its number and the moment it started, and ended with everything it started. A process
// without QualityLayer's mark is never touched, whatever number or port it has.

import { spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { closeSync, openSync, rmSync } from "node:fs"
import * as http from "node:http"
import * as https from "node:https"
import { connect, createServer } from "node:net"
import type { Ctx } from "../../ctx.ts"
import { sanitizeDiagnosticText } from "../factory/components/diagnostic-text.ts"
import { killProcessTree, windows } from "../platform.ts"
import type { ProcessIdentity } from "../run/contracts.ts"
import { OWNER_ENV } from "../run/processes.ts"
import { cleanupOwned, identityState, ownedProcesses, processIdentity } from "../run/registry.ts"
import type { PartState } from "./state.ts"

const LOG_MAX_BYTES = 1024 * 1024
const LOG_KEPT_BYTES = 128 * 1024
const TAIL_LINES = 12
const TAIL_CHARS = 1200
const ANSWER_MS = 2000

type Owned = Pick<PartState, "owner" | "process">

/** A new mark: the secret its processes carry in their environment, and its hash for the file. */
export function newOwner(): { hash: string; env: Record<string, string> } {
  const secret = randomBytes(32).toString("hex")
  return {
    hash: createHash("sha256").update(secret).digest("hex"),
    env: { [OWNER_ENV]: secret },
  }
}

/** Whether something QualityLayer started for this part still runs. */
export function runs({ owner, process }: Owned): boolean {
  if (process && identityState(process) === "live") return true
  if (owner === undefined || windows) return false
  try {
    return ownedProcesses(undefined, owner).length > 0
  } catch {
    return false
  }
}

/** Ends what QualityLayer started for this part, and nothing else. */
export async function endProcess({ owner, process }: Owned): Promise<void> {
  if (owner === undefined) return
  if (!windows) await cleanupOwned(process, [], undefined, owner)
  else if (process && identityState(process) === "live") killProcessTree(process.pid)
}

export type StartedProcess = {
  pid: number
  identity: ProcessIdentity | null
  exitCode: () => number | null
}

export async function startProcess(
  [program, ...args]: readonly string[],
  at: { cwd: string; env: Record<string, string>; log: string },
): Promise<StartedProcess> {
  // A new file, written at its end: that is what lets it be cut while the process writes on.
  rmSync(at.log, { force: true })
  const log = openSync(at.log, "a", 0o600)
  try {
    const child = spawn(program as string, args, {
      cwd: at.cwd,
      env: at.env,
      detached: true,
      windowsHide: true,
      windowsVerbatimArguments: windows,
      stdio: ["ignore", log, log],
    })
    let exitCode: number | null = null
    child.once("exit", (code) => {
      exitCode = code ?? 1
    })
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve)
      child.once("error", reject)
    })
    child.unref()
    const pid = child.pid as number
    return { pid, identity: processIdentity(pid, "lead"), exitCode: () => exitCode }
  } finally {
    closeSync(log)
  }
}

const connects = (host: string, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ host, port })
    const over = (answers: boolean) => {
      socket.destroy()
      resolve(answers)
    }
    socket.setTimeout(ANSWER_MS, () => over(false))
    socket.once("connect", () => over(true))
    socket.once("error", () => over(false))
  })

/** An address on this computer is asked without the proxy that `fetch` takes from the environment. */
const asksHere = (url: URL): Promise<boolean> =>
  new Promise((resolve) => {
    const { get } = url.protocol === "https:" ? https : http
    const over = (answers: boolean) => {
      clearTimeout(limit)
      resolve(answers)
      request.destroy()
    }
    const request = get(url, { agent: false }, ({ statusCode = 500 }) => over(statusCode < 400))
    const limit = setTimeout(() => over(false), ANSWER_MS)
    request.on("error", () => over(false))
  })

/** Whether an address answers: http below status 400, tcp with a connection. */
export async function answers(ctx: Ctx, address: string): Promise<boolean> {
  const url = URL.parse(address)
  if (url === null) return false
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (url.protocol === "tcp:") return connects(host, Number(url.port))
  if (/^(localhost|127\..*|::1)$/.test(host)) return asksHere(url)
  try {
    const response = await ctx.http.fetch(address, {
      redirect: "manual",
      signal: AbortSignal.timeout(ANSWER_MS),
    })
    await response.body?.cancel()
    return response.status < 400
  } catch {
    return false
  }
}

const listens = (port: number): Promise<number | null> =>
  new Promise((resolve) => {
    const server = createServer()
    server.once("error", () => resolve(null))
    server.listen(port, "127.0.0.1", () => {
      const at = server.address()
      server.close(() => resolve(typeof at === "object" && at !== null ? at.port : null))
    })
  })

/** macOS lets 127.0.0.1 be taken beside a program that listens everywhere: that one is asked for too. */
async function free(wanted: number): Promise<number | null> {
  const port = await listens(wanted)
  if (port === null) return null
  const held = await Promise.all(["127.0.0.1", "::1"].map((host) => connects(host, port)))
  return held.includes(true) ? null : port
}

/** The port asked for while nobody has it, else a free one. */
export async function freePort(wanted = 0): Promise<number> {
  for (const each of [wanted, 0, 0, 0]) {
    const port = await free(each)
    if (port !== null) return port
  }
  throw new Error("This computer has no free port.")
}

/** The last lines a process wrote, without `secrets` and what looks like a key or a token. */
export async function lastLines(
  ctx: Ctx,
  log: string,
  secrets: readonly string[],
): Promise<string> {
  const size = (await ctx.fs.stat?.(log))?.size ?? 0
  const from = Math.max(0, size - 16_384)
  const read = (await ctx.fs.readRange?.(log, from, 16_384)) ?? ""
  // A line cut at its start could show the end of a secret.
  const text = from > 0 ? read.slice(read.indexOf("\n") + 1) : read
  const known = secrets.reduce((said, secret) => said.replaceAll(secret, "[REDACTED]"), text)
  return sanitizeDiagnosticText(known, known.length)
    .split("\n")
    .slice(-TAIL_LINES)
    .join("\n")
    .slice(-TAIL_CHARS)
}

/** Cuts a log that grew past its cap back to its newest part, while its process writes on. */
export async function capLog(ctx: Ctx, log: string | undefined): Promise<void> {
  const size = log === undefined ? 0 : ((await ctx.fs.stat?.(log).catch(() => null))?.size ?? 0)
  if (log === undefined || size <= LOG_MAX_BYTES) return
  const kept = (await ctx.fs.readRange?.(log, size - LOG_KEPT_BYTES, LOG_KEPT_BYTES)) ?? ""
  await ctx.fs.writeFile(log, kept)
}
