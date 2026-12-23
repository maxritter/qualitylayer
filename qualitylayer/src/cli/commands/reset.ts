// reset --first-start: this computer starts QualityLayer again as on its first day (Setup, the
// first-task page, the tour) while the installed CLI, skills and mod stay.
// The App and its server stop, and the files that remember the setup move into a dated folder
// under first-start/; `reset --restore <folder>` moves them back. Nothing is deleted: what a
// restore would cover is moved aside into the folder's own replaced/ first.

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { liveLock, stopCockpit } from "../../server/lock.ts"

const USAGE = "usage: qualitylayer reset --first-start · reset --restore <folder>"

/**
 * What decides a first start, in the QualityLayer home: the App's own record, the settings Setup
 * writes, the projects and tasks Home lists, the cost, and what the App has already shown. The
 * team-*.json, bin, skill, mod, workflow, peers and runs are not in it.
 */
export const FIRST_START_FILES = [
  "app.json",
  "config.json",
  "projects",
  "cost",
  "cost-sessions",
  "helper-history.json",
  "interaction-shell-notifications.json",
  "cockpit.mentioned",
]
/** The macOS App's page storage (its WebKit data and caches), under the person's Library. */
const APP_ID = "dev.qualitylayer.app"

type Moved = { from: string; to: string }
type Record_ = { at: string; moved: Moved[] }

/** The App runs against the standard home only; a test or a second home leaves it alone. */
function standardHome(ctx: Ctx): boolean {
  return resolve(ctx.home) === resolve(homedir(), ".qualitylayer")
}

/** Quit the macOS App and wait up to 20 s for it to go; true when it is not running. */
function quitApp(): boolean {
  if (process.platform !== "darwin") return true
  // The system's own copies by path: nothing earlier on PATH may answer for them.
  const running = () => spawnSync("/usr/bin/pgrep", ["-x", "QualityLayer"]).status === 0
  if (!running()) return true
  spawnSync("/usr/bin/osascript", ["-e", 'tell application "QualityLayer" to quit'], {
    stdio: "ignore",
  })
  for (let waited = 0; waited < 20; waited++) {
    if (!running()) return true
    Bun.sleepSync(1000)
  }
  return false
}

/** Stop the App (standard home only) and the server; an error says which one is still running. */
async function stopEverything(ctx: Ctx): Promise<string | null> {
  if (standardHome(ctx) && !quitApp())
    return "the QualityLayer App did not quit; quit it yourself and run this again"
  const lock = await liveLock(ctx)
  if (lock !== null && !(await stopCockpit(ctx, lock)))
    return `cannot stop the QualityLayer App's server (pid ${lock.pid}); nothing was moved`
  return null
}

/** Every place a first start clears, and where it goes inside the reset folder. */
function sourcesOf(ctx: Ctx, folder: string): Moved[] {
  const sources = FIRST_START_FILES.map((name) => ({
    from: join(ctx.home, name),
    to: join(folder, "home", name),
  }))
  if (standardHome(ctx) && process.platform === "darwin") {
    const library = join(homedir(), "Library")
    sources.push(
      { from: join(library, "WebKit", APP_ID), to: join(folder, "WebKit", APP_ID) },
      { from: join(library, "Caches", APP_ID), to: join(folder, "Caches", APP_ID) },
    )
  }
  return sources
}

function stamp(now: number): string {
  return new Date(now).toISOString().replace(/[:.]/g, "-")
}

export async function resetCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args[0] === "--first-start" && args.length === 1) return firstStart(ctx)
  if (args[0] === "--restore" && args[1] !== undefined && args.length === 2)
    return restore(ctx, args[1])
  return err({ code: "bad_args", message: USAGE })
}

async function firstStart(ctx: Ctx): Promise<Result<unknown>> {
  const stopped = await stopEverything(ctx)
  if (stopped !== null) return err({ code: "bad_args", message: stopped })
  const folder = join(ctx.home, "first-start", stamp(ctx.clock.now()))
  mkdirSync(folder, { recursive: true })
  const moved: Moved[] = []
  for (const item of sourcesOf(ctx, folder)) {
    if (!existsSync(item.from)) continue
    mkdirSync(dirname(item.to), { recursive: true })
    renameSync(item.from, item.to)
    moved.push(item)
  }
  const record: Record_ = { at: new Date(ctx.clock.now()).toISOString(), moved }
  writeFileSync(join(folder, "reset.json"), `${JSON.stringify(record, null, 2)}\n`)
  return ok({
    folder,
    moved: moved.map((item) => item.from),
    summary: [
      `Moved ${moved.length} items to ${folder}; the installed CLI stays.`,
      "Open the QualityLayer App for a first start.",
      `To undo: qualitylayer reset --restore ${folder}`,
    ],
  })
}

async function restore(ctx: Ctx, given: string): Promise<Result<unknown>> {
  const folder = resolve(given)
  const parent = resolve(ctx.home, "first-start")
  if (dirname(folder) !== parent)
    return err({
      code: "bad_args",
      message: `${given} is not a reset folder; it is one inside ${parent}`,
    })
  let record: Record_
  try {
    record = JSON.parse(readFileSync(join(folder, "reset.json"), "utf8")) as Record_
  } catch {
    return err({ code: "bad_args", message: `${folder} has no readable reset.json` })
  }
  const stopped = await stopEverything(ctx)
  if (stopped !== null) return err({ code: "bad_args", message: stopped })
  // A restore moves only the places a reset clears, from where this folder keeps them: an edited
  // reset.json cannot point it anywhere else.
  const allowed = new Map(sourcesOf(ctx, folder).map((item) => [item.from, item.to]))
  const replaced = join(folder, "replaced", stamp(ctx.clock.now()))
  const restored: string[] = []
  for (const item of record.moved) {
    if (allowed.get(item.from) !== item.to || !existsSync(item.to)) continue
    if (existsSync(item.from)) {
      const aside = join(replaced, basename(dirname(item.to)), basename(item.from))
      mkdirSync(dirname(aside), { recursive: true })
      renameSync(item.from, aside)
    }
    mkdirSync(dirname(item.from), { recursive: true })
    renameSync(item.to, item.from)
    restored.push(item.from)
  }
  return ok({
    folder,
    restored,
    summary: [
      `Restored ${restored.length} items from ${folder}.`,
      ...(existsSync(replaced) ? [`What the first start had written is kept in ${replaced}.`] : []),
      "Open the QualityLayer App to continue where you were.",
    ],
  })
}
