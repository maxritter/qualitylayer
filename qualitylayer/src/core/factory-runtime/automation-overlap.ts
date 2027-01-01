// The overlap guard: another watcher already at work on this computer (`.claude/scheduled_tasks.json`
// or legacy PR watch) keeps an automation that starts tasks off (default `"keep-existing"`).

import type { Ctx } from "../../ctx.ts"
import type {
  FactoryAutomationDef,
  FactorySpec,
  LocalAutomationRuntimeState,
} from "../../factory-contracts.ts"
import { readConfig } from "../config.ts"
import { githubEventOf } from "./github-event-names.ts"
import { resolveContainedPath } from "./paths.ts"

type Overlap = Omit<NonNullable<LocalAutomationRuntimeState["overlapWarning"]>, "resolution">

const TASKS_FILE = ".claude/scheduled_tasks.json"

/** Whether a tick only reports under Runs: it reads, so nothing it does can double another watcher's work. */
export function onlyReports(def: FactoryAutomationDef, spec: FactorySpec | undefined): boolean {
  const mode = def.dispatchMode ?? spec?.dispatchMode
  return mode === undefined ? spec?.kind === "automation" : mode === "run-log"
}

/** Whether this automation could double what Claude Code's own scheduled tasks do. */
const mayDoubleClaudeTasks = (automation: FactoryAutomationDef): boolean =>
  automation.dedupeAgainst?.includes("claude-scheduled-tasks") ||
  automation.triggers.some((t) => t.schedule !== undefined)

/** Whether it could double legacy pull-request watching (`pullRequests.watch`). */
const mayDoublePrWatch = (automation: FactoryAutomationDef): boolean =>
  automation.dedupeAgainst?.includes("standard-pr-watch") ||
  automation.triggers.some(
    // An event of GitHub starts something once, and only for the people its file names.
    (t) => (t.provider === "github" || t.provider === "bitbucket") && githubEventOf(t) === null,
  )

/** The tasks in the file: a list alone, or under `tasks`. */
function scheduledTasks(parsed: unknown): readonly unknown[] {
  if (Array.isArray(parsed)) return parsed
  const tasks = (parsed as { tasks?: unknown } | null)?.tasks
  return Array.isArray(tasks) ? tasks : []
}

async function claudeTasksOverlap(ctx: Ctx, checkoutRoot: string): Promise<Overlap | null> {
  try {
    const path = resolveContainedPath(checkoutRoot, TASKS_FILE)
    if (!(await ctx.fs.exists(path))) return null
    const tasks = scheduledTasks(JSON.parse(await ctx.fs.readFile(path)))
    if (tasks.length === 0) return null
    return {
      source: TASKS_FILE,
      detail: `Found ${tasks.length} scheduled task(s) in ${TASKS_FILE}. This automation starts tasks, so it stays off while they run.`,
    }
  } catch {
    // Missing or unreadable file means no overlap.
    return null
  }
}

async function prWatchOverlap(ctx: Ctx): Promise<Overlap | null> {
  const cfg = await readConfig(ctx).catch(() => null)
  if (cfg?.pullRequests.watch !== true) return null
  return {
    source: "legacy-pr-watch",
    detail:
      "Legacy pull-request watching is active in Settings. This automation starts tasks, so it stays off while they run.",
  }
}

export async function detectAutomationOverlap(
  ctx: Ctx,
  checkoutRoot: string,
  automation: FactoryAutomationDef,
  currentResolution?: "keep-existing" | "transfer-to-factory",
): Promise<LocalAutomationRuntimeState["overlapWarning"] | undefined> {
  const overlap =
    (mayDoubleClaudeTasks(automation) ? await claudeTasksOverlap(ctx, checkoutRoot) : null) ??
    (mayDoublePrWatch(automation) ? await prWatchOverlap(ctx) : null)
  return overlap ? { ...overlap, resolution: currentResolution ?? "keep-existing" } : undefined
}
