// Keeps a Mac awake while an agent works: one `caffeinate` of the running server's, started with the
// first agent at work and ended with the last. `-i` stops only the sleep of an idle computer (a closed
// lid still sleeps), and `-w` ends it with the server, also after a crash. Looking starts no process.

import { type ChildProcess, spawn } from "node:child_process"
import { basename, join } from "node:path"
import { isNativeAgent } from "../core/agents/ids.ts"
import { agentName } from "../core/board/search.ts"
import { readConfig } from "../core/config.ts"
import { knownProjectIds } from "../core/factory-runtime/enabled-automations.ts"
import { type RoundAtWork, readSchedulerState } from "../core/factory-runtime/scheduler-state.ts"
import { recordLiveness } from "../core/process-info.ts"
import { untouchedRun } from "../core/run/bind.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { listedRun } from "../core/run/listed-run.ts"
import { nativeProcess } from "../core/run/processes.ts"
import { listRuns, readRun } from "../core/run/registry.ts"
import { sessionVerdict } from "../core/run/sessions-view.ts"
import { pidAlive } from "../core/self.ts"
import { MACOS_CAFFEINATE } from "../core/system-programs.ts"
import type { Ctx } from "../ctx.ts"
import { describeRun } from "./agent-sessions.ts"
import { hostMayLive } from "./machines/idle-rule.ts"
import type { Hub, StreamEvent } from "./watch-hub.ts"

const LOOK_MS = 20_000
/** Changes that come together are one look. */
const HEARD_MS = 500
/** Besides a session's files: the settings, and where a background factory's round begins and ends. */
const HEARD_FILES = new Set(["config.json", "factory-inbound-state.json"])
const ENDED = "caffeinate ended by itself."

/** What the server last found; `caffeinate` is the process that keeps the computer awake. */
type Found = { server: number; caffeinate: number | null; reason: string }
/** The session found at work, kept so that the next look asks it first and names it without reading its task. */
type Worker = { run: string; reason: string }

const foundPath = (ctx: Ctx) => join(ctx.home, "keep-awake.json")

const isAtWork = async (ctx: Ctx, run: RunRecord): Promise<boolean> =>
  listedRun(run) &&
  hostMayLive(run) &&
  // A plain session nobody has typed into has ended no turn, and does nothing.
  !(run.purpose.kind === "terminal" && untouchedRun(run)) &&
  (await sessionVerdict(ctx, run)).state === "working"

function* lastWorkerFirst(ctx: Ctx, last: Worker | null): Generator<RunRecord> {
  const run = last === null ? null : readRun(ctx.home, last.run)
  if (run !== null) yield run
  yield* listRuns(ctx.home)
}

async function workingSession(ctx: Ctx, last: Worker | null): Promise<Worker | null> {
  for (const run of lastWorkerFirst(ctx, last)) {
    if (!(await isAtWork(ctx, run))) continue
    if (run.id === last?.run) return last
    const { task } = await describeRun(ctx)(run)
    const agent = isNativeAgent(run.agent) ? agentName(run.agent) : "An agent"
    return { run: run.id, reason: `${agent} works on “${task}”.` }
  }
  return null
}

/** `recordLiveness` with the process's start read from the system itself, not through `ps`. */
function roundIsAtWork({ pid, ...round }: RoundAtWork): boolean {
  if (pid === undefined) return false
  const starts = new Map<number, string>()
  try {
    const start = nativeProcess(pid)?.processStart
    if (start !== undefined) starts.set(pid, start)
  } catch {
    // Unreadable is not ended: the round goes on, as for its scheduler.
  }
  return recordLiveness({ ...round, pid }, starts) !== "dead"
}

async function workingRound(ctx: Ctx): Promise<string | null> {
  for (const projectId of await knownProjectIds(ctx)) {
    const { entries } = await readSchedulerState(ctx, projectId)
    for (const [key, { round }] of Object.entries(entries))
      if (round && roundIsAtWork(round))
        return `The factory ${key.split("::")[1]} works in the background.`
  }
  return null
}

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
    return last?.reason ?? (await workingRound(ctx))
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
