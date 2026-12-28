// Start the real Cockpit (the built binary's `serve`) against a test HOME.
// The suites never rely on autostart: tmpRepo sets QUALITYLAYER_NO_COCKPIT, so
// a server exists only when a test starts one here and stops it afterwards.

import { join } from "node:path"
import { type NativeProcess, nativeProcess } from "../../src/core/run/processes.ts"
import { pidAlive } from "../../src/core/self.ts"
import { realCtx } from "../../src/ctx.ts"
import { liveLock } from "../../src/server/lock.ts"
import { readDisplayedGate } from "./gateSnapshot.ts"
import { killTreeAndWait, killTreeAndWaitSync } from "./processTree.ts"
import { BINARY, type TmpRepo } from "./tmpRepo.ts"

export type Cockpit = {
  pid: number
  port: number
  token: string
  base: string
  /** A same-origin API call with the launch token. */
  api(path: string, init?: RequestInit): Promise<Response>
  json(path: string, init?: RequestInit): Promise<Record<string, unknown>>
  stop(): Promise<void>
  kill(): Promise<void>
  killSync(): void
}

/** The server writes its lock a moment after it starts; ask often, for the same five seconds as ever. */
const POLL_MS = 10
const POLLS = 500

const ownedChildren = new Map<
  number,
  { identity: NativeProcess | undefined; exited: Promise<number> }
>()

export function lockFile(repo: TmpRepo): string {
  return join(repo.home, ".qualitylayer", "cockpit.lock")
}

export async function readLockFile(
  repo: TmpRepo,
): Promise<{ pid: number; port: number; token: string } | null> {
  const file = Bun.file(lockFile(repo))
  if (!(await file.exists())) return null
  try {
    return (await file.json()) as { pid: number; port: number; token: string }
  } catch {
    return null
  }
}

/**
 * A port far from the default, spread so parallel test files do not meet, and one that can be bound.
 * Below the ranges systems give to outgoing connections (Windows from 49152, Linux from 32768): a
 * Windows runner reserves blocks of ports there for Hyper-V, and a server asked to scan 20 ports from
 * inside a reserved block finds none ("no free port from 49824 to 49843" came from three different
 * tests, and the ports of those messages form one block 49824 to 49857).
 */
export function testPort(): number {
  let port = 20000 + Math.floor(Math.random() * 12000)
  for (let tries = 0; tries < 50; tries++) {
    try {
      Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } }).stop(true)
      return port
    } catch {
      port = 20000 + Math.floor(Math.random() * 12000)
    }
  }
  return port
}

/** The cookie of a browser the server's key signed in: approvals and answers need one. */
export async function browserCookie(base: string, token: string): Promise<string> {
  const headers = { "x-qualitylayer-token": token, origin: base }
  const answer = await fetch(`${base}/api/session`, { method: "POST", headers })
  return answer.headers.get("set-cookie")?.split(";")[0] ?? ""
}

/** The calls a browser makes to a running Cockpit: its session, the launch token and its own origin. */
function connect(lock: { port: number; token: string }) {
  const { port, token } = lock
  const base = `http://127.0.0.1:${port}`
  let signedIn: Promise<string> | undefined
  /** What the person does on a task needs their browser's session. */
  const session = async (path: string, method = "GET"): Promise<Record<string, string>> => {
    if (method === "GET" || !path.startsWith("/api/tasks/")) return {}
    signedIn ??= browserCookie(base, token)
    return { cookie: await signedIn }
  }
  const api = async (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: {
        "x-qualitylayer-token": token,
        origin: base,
        ...(await session(path, init.method)),
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    })
  return {
    port,
    token,
    base,
    api,
    json: async (path: string, init?: RequestInit) =>
      (await (await api(path, init)).json()) as Record<string, unknown>,
  }
}

/** A Cockpit that started earlier for this HOME (one lives per HOME): the same calls, stopped by its id. */
function attach(
  lock: { pid: number; port: number; token: string },
  owned?: NativeProcess,
): Cockpit {
  const child = ownedChildren.get(lock.pid)
  if (
    child !== undefined &&
    owned !== undefined &&
    (child.identity?.uid !== owned.uid || child.identity.nativeStart !== owned.nativeStart)
  )
    throw new Error("The fixture Cockpit's native identity changed")
  const end = (signal: NodeJS.Signals) => async () => {
    if (signal === "SIGKILL") {
      await killTreeAndWait(lock.pid, owned)
      await child?.exited
      return
    }
    try {
      process.kill(lock.pid, signal)
    } catch {
      return
    }
    if (child !== undefined) await child.exited
    else for (let i = 0; i < POLLS && pidAlive(lock.pid); i++) await Bun.sleep(POLL_MS)
  }
  return {
    ...connect(lock),
    pid: lock.pid,
    stop: end("SIGTERM"),
    kill: end("SIGKILL"),
    killSync: () => killTreeAndWaitSync(lock.pid, owned),
  }
}

/** `binary` drives another build than the development one, e.g. a release build. */
export async function startCockpit(repo: TmpRepo, binary = BINARY): Promise<Cockpit> {
  let identity: NativeProcess | undefined
  const running = await liveLock(
    realCtx({ env: repo.env, cwd: repo.repo }),
    process.platform === "win32"
      ? undefined
      : (pid) => {
          identity = nativeProcess(pid) ?? undefined
          return identity ?? null
        },
  )
  if (running !== null) return attach(running, identity)
  const proc = Bun.spawn([binary, "serve", "--port", String(testPort())], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const exited = proc.exited
  // The command line reports its errors on stdout (the one `{ ok: false, error }` shape), so a
  // server that ends early says why there; both streams are kept, the last 4 KB of each.
  let stderr = ""
  let stdout = ""
  const keep = async (
    stream: ReadableStream<Uint8Array>,
    name: string,
    into: (text: string) => void,
  ) => {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let text = ""
    try {
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        text = (text + decoder.decode(chunk.value, { stream: true })).slice(-4096)
        into(text)
      }
      text = (text + decoder.decode()).slice(-4096)
    } catch (cause) {
      text = `${text}\nCould not read startup ${name}: ${String(cause)}`.slice(-4096)
    } finally {
      reader.releaseLock()
    }
    into(text)
  }
  const drain = Promise.all([
    keep(proc.stderr, "stderr", (text) => {
      stderr = text
    }),
    keep(proc.stdout, "stdout", (text) => {
      stdout = text
    }),
  ])
  let lock: { pid: number; port: number; token: string } | null = null
  for (let i = 0; i < POLLS && lock === null; i++) {
    await Bun.sleep(POLL_MS)
    if (proc.exitCode !== null) {
      await drain
      throw new Error(
        `the Cockpit exited before writing its lock (exit ${proc.exitCode}); stderr: ${stderr || "(empty)"}; stdout: ${stdout || "(empty)"}`,
      )
    }
    const found = await readLockFile(repo)
    if (found !== null && found.pid === proc.pid) lock = found
  }
  if (lock === null) {
    proc.kill()
    throw new Error(
      `the Cockpit did not write its lock (exit ${proc.exitCode ?? "still running at deadline"}); stderr: ${stderr || "(empty)"}; stdout: ${stdout || "(empty)"}`,
    )
  }
  const owned = process.platform === "win32" ? undefined : (nativeProcess(proc.pid) ?? undefined)
  if (process.platform !== "win32" && owned === undefined)
    throw new Error(
      `The Cockpit became inactive before readiness; stderr: ${stderr || "(empty)"}; stdout: ${stdout || "(empty)"}`,
    )
  const child = { identity: owned, exited }
  ownedChildren.set(proc.pid, child)
  void exited.then(() => {
    if (ownedChildren.get(proc.pid) === child) ownedChildren.delete(proc.pid)
  })
  return {
    ...connect(lock),
    pid: proc.pid,
    stop: async () => {
      proc.kill("SIGTERM")
      await exited
    },
    kill: async () => {
      if (proc.exitCode !== null) return
      await killTreeAndWait(proc.pid, owned)
      await exited
    },
    killSync: () => killTreeAndWaitSync(proc.pid, owned),
  }
}

export type Decision = { status: number; json: Record<string, unknown> }

/**
 * What a person does with the Cockpit's Approve button: the token-guarded gate route, as the
 * browser calls it. A Cockpit already serving this HOME is used; otherwise one starts for the
 * repository and stops with it. `slug` picks the task when the Cockpit lists several.
 */
export async function decideInCockpit(
  repo: TmpRepo,
  decision: "approved" | "changes",
  options: {
    slug?: string
    remark?: string
    without?: string[]
    /** The final approval's choice: "pull-request" opens the pull request at the approval. */
    ship?: "pull-request" | "only" | "commands"
  } = {},
): Promise<Decision> {
  const lock = await readLockFile(repo)
  const server = await startCockpit(repo)
  if (lock === null || !pidAlive(lock.pid)) {
    repo.onCleanup(() => server.killSync())
  }
  const tasks = ((await server.json("/api/tasks")).tasks ?? []) as {
    id: string
    slug: string
    action: string | null
  }[]
  const named = tasks.filter((t) => options.slug === undefined || t.slug === options.slug)
  const waiting = named.filter((t) => t.action === "review" || t.action === "final")
  const task = named.length === 1 ? named[0] : waiting.length === 1 ? waiting[0] : undefined
  if (task === undefined) {
    throw new Error(`the Cockpit lists ${named.length} tasks (${waiting.length} waiting): name one`)
  }
  // Only the place the task names takes the approval: a scripted task started for the terminal is set
  // to the App first, as a person who wants to approve there would do in Settings.
  await repo.run(["task", "set", "approvals=app", "--task", task.slug])
  const reply = await server.api(`/api/tasks/${encodeURIComponent(task.id)}/gate`, {
    method: "POST",
    body: JSON.stringify({
      decision,
      ...(await readDisplayedGate((path) => server.json(path), task.id)),
      ...(options.remark !== undefined ? { remark: options.remark } : {}),
      ...(options.without !== undefined ? { without: options.without } : {}),
      ...(options.ship !== undefined ? { ship: options.ship } : {}),
    }),
  })
  return { status: reply.status, json: (await reply.json()) as Record<string, unknown> }
}

/** The person's Approve: the decision the agent's own `gate decide approve` no longer records. */
export const approveInCockpit = (
  repo: TmpRepo,
  options: {
    slug?: string
    without?: string[]
    ship?: "pull-request" | "only" | "commands"
  } = {},
): Promise<Decision> => decideInCockpit(repo, "approved", options)
