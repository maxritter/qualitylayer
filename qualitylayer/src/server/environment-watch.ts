// Stops a task's running product at the end of the task, once nobody used it for a while, and when its
// start was cut off (core/environment/due.ts says when). Without one it costs nothing: it hears of each
// through the file it is written to, and has one timer per task while something runs.

import { basename, dirname, join } from "node:path"
import { capLogs, environmentDown } from "../core/environment/down.ts"
import { environmentDue } from "../core/environment/due.ts"
import {
  ENVIRONMENT_FILE,
  type EnvironmentState,
  environmentFile,
  readEnvironment,
} from "../core/environment/state.ts"
import type { Ctx } from "../ctx.ts"
import type { Hub } from "./watch.ts"

/** While something runs its logs are cut now and then, and a missed event is made up for. */
const LOOK_MS = 5 * 60_000
/** A start that dies says nothing: until it is over it is looked after more often. */
const START_LOOK_MS = 15_000
/** Writes that come together are one look. */
const HEARD_MS = 200
/** The files of a task that say it went on or ended. */
const MOVES = new Set([ENVIRONMENT_FILE, "factory.lock.json", "archived.json"])

const watched = new Map<string, ReturnType<typeof setTimeout>>()

/** Whether something a task started runs: the server that stops it stays. */
export const environmentRuns = (): boolean => watched.size > 0

/** The tasks of this home that have an environment on file. */
async function knownEnvironments(ctx: Ctx): Promise<string[]> {
  const found: string[] = []
  const projects = join(ctx.home, "projects")
  for (const project of await ctx.fs.readdir(projects).catch(() => [])) {
    const tasks = join(projects, project, "tasks")
    for (const task of await ctx.fs.readdir(tasks).catch(() => []))
      if (await ctx.fs.exists(environmentFile(join(tasks, task)))) found.push(join(tasks, task))
  }
  return found
}

/** How long it may still run; null while nothing of the task does. */
async function timeLeft(ctx: Ctx, dir: string, state: EnvironmentState | null) {
  const due = await environmentDue(ctx, dir, state)
  return due === null ? null : due - ctx.clock.now()
}

const stopWhenDue = (ctx: Ctx, dir: string): Promise<void> =>
  environmentDown(ctx, dir, async (now) => ((await timeLeft(ctx, dir, now)) ?? 1) <= 0)

export function startEnvironmentWatch(ctx: Ctx, hub: Hub): () => void {
  let over = false
  const forget = (dir: string) => {
    clearTimeout(watched.get(dir))
    watched.delete(dir)
  }
  const lookIn = (dir: string, ms: number) => {
    clearTimeout(watched.get(dir))
    const timer = setTimeout(() => void look(dir).catch(() => lookIn(dir, LOOK_MS)), ms)
    timer.unref()
    watched.set(dir, timer)
  }
  const look = async (dir: string): Promise<void> => {
    const state = await readEnvironment(ctx, dir)
    const ms = await timeLeft(ctx, dir, state)
    if (over) return
    if (state === null || ms === null) return forget(dir)
    if (ms > 0) {
      await capLogs(ctx, state)
      return lookIn(dir, Math.min(ms, state.starting === undefined ? LOOK_MS : START_LOOK_MS))
    }
    await stopWhenDue(ctx, dir)
    // A start that came first keeps it; otherwise nothing is left to look after.
    if (!over) lookIn(dir, HEARD_MS)
  }
  const stopHearing = hub.observe(({ path = "" }) => {
    const [dir, file] = [dirname(path), basename(path)]
    if (file === ENVIRONMENT_FILE || (watched.has(dir) && MOVES.has(file))) lookIn(dir, HEARD_MS)
  })
  void knownEnvironments(ctx).then((dirs) =>
    Promise.all(dirs.map((dir) => look(dir).catch(() => lookIn(dir, LOOK_MS)))),
  )
  return () => {
    over = true
    stopHearing()
    for (const dir of [...watched.keys()]) forget(dir)
  }
}
