// Keeps a Mac awake while an agent works: one `caffeinate` of the running server's, started with the
// first agent at work and ended with the last. `-i` stops only the sleep of an idle computer (a closed
// lid still sleeps), and `-w` ends it with the server, also after a crash. Looking starts no process.

import { type ChildProcess, spawn } from "node:child_process"
import { basename, join } from "node:path"
import { readConfig } from "../core/config.ts"
import { pidAlive } from "../core/self.ts"
import { MACOS_CAFFEINATE } from "../core/system-programs.ts"
import type { Ctx } from "../ctx.ts"
import { type Worker, workingFactory, workingSession } from "./keep-awake-reason.ts"
import type { Hub, StreamEvent } from "./watch-hub.ts"

const LOOK_MS = 20_000
/** Changes that come together are one look. */
const HEARD_MS = 500
/** Besides a session's files: the settings, and where a factory's round or report begins and ends. */
const HEARD_FILES = new Set(["config.json", "factory-inbound-state.json"])
const ENDED = "caffeinate ended by itself."

/** What the server last found; `caffeinate` is the process that keeps the computer awake. */
type Found = { server: number; caffeinate: number | null; reason: string }

const foundPath = (ctx: Ctx) => join(ctx.home, "keep-awake.json")

/** The one child, and why it is missing when it should run. */
class Caffeinate {
  private child: ChildProcess | null = null
  problem: string | null = null

  constructor(
    private readonly program: readonly [string, ...string[]],
    private readonly failed: () => void,
  ) {}

  get pid(): number | null {
    return this.child?.pid ?? null
  }

  start(): void {
    if (this.child !== null || this.problem !== null) return
    const [command, ...args] = this.program
    const child = spawn(command, [...args, "-i", "-w", String(process.pid)], { stdio: "ignore" })
    this.child = child
    const gone = (problem: string) => {
      if (this.child !== child) return
      this.child = null
      this.problem = problem
      this.failed()
    }
    child.once("error", (error) => gone(`caffeinate could not be started: ${error.message}`))
    child.once("exit", () => gone(ENDED))
    child.unref()
  }

  stop(): void {
    const { child } = this
    this.child = null
    this.problem = null
    child?.kill()
  }
}

async function readFound(ctx: Ctx): Promise<Found | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(foundPath(ctx))) as Found
  } catch {
    return null
  }
}

async function saveFound(ctx: Ctx, found: Found): Promise<void> {
  // Compared with the file, not with what was written last: a server on its way out may have written too.
  if (JSON.stringify(await readFound(ctx)) === JSON.stringify(found)) return
  await ctx.fs.atomicWrite(foundPath(ctx), JSON.stringify(found), { mode: 0o600 })
}

const isNews = ({ type, path }: StreamEvent): boolean =>
  type === "run-changed" || (path !== undefined && HEARD_FILES.has(basename(path)))

/** Looks now, on news and now and then. Returns what ends it, with the child. */
export function startKeepAwake(
  ctx: Ctx,
  hub: Hub,
  platform: NodeJS.Platform = process.platform,
  program: readonly [string, ...string[]] = [MACOS_CAFFEINATE],
): () => void {
  if (platform !== "darwin") return () => {}
  let over = false
  let last: Worker | null = null
  let heard: ReturnType<typeof setTimeout> | undefined
  let looks = Promise.resolve()

  const working = async (): Promise<string | null> => {
    last = await workingSession(ctx, last)
    return last?.reason ?? (await workingFactory(ctx))
  }
  const lookOnce = async () => {
    const wanted = (await readConfig(ctx)).keepAwake
    const reason = wanted ? await working() : null
    if (over) return
    if (reason === null) caffeinate.stop()
    else caffeinate.start()
    await saveFound(ctx, {
      server: process.pid,
      caffeinate: caffeinate.pid,
      reason:
        caffeinate.problem ?? reason ?? (wanted ? "No agent works." : "Switched off in Settings."),
    })
  }
  // One after the other, so there is never a second child.
  const look = () => {
    looks = looks.then(lookOnce).catch(() => {})
  }
  const lookSoon = () => {
    if (over) return
    heard ??= setTimeout(() => {
      heard = undefined
      look()
    }, HEARD_MS)
    heard.unref()
  }
  const caffeinate = new Caffeinate(program, lookSoon)
  const timer = setInterval(() => {
    // One that failed is tried again here, not with every change.
    caffeinate.problem = null
    look()
  }, LOOK_MS)
  timer.unref()
  const stopHearing = hub.observe((event) => {
    if (isNews(event)) lookSoon()
  })
  look()
  return () => {
    over = true
    stopHearing()
    clearInterval(timer)
    clearTimeout(heard)
    caffeinate.stop()
  }
}

/** Whether the server with this pid keeps the computer awake now, and why or why not. Starts nothing. */
export async function awakeNow(
  ctx: Ctx,
  server: number | null,
  platform: NodeJS.Platform = process.platform,
): Promise<{ on: boolean; reason: string }> {
  const off = (reason: string) => ({ on: false, reason })
  if (platform !== "darwin") return off("Only on a Mac.")
  if (server === null) return off("The server is not running.")
  const found = await readFound(ctx)
  if (found?.server !== server) return off("The server has not looked yet.")
  if (found.caffeinate === null) return off(found.reason)
  return pidAlive(found.caffeinate) ? { on: true, reason: found.reason } : off(ENDED)
}
