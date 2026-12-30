// Helpers that run side by side report what they are doing, one line each, so
// the Cockpit can show where a step stands. A helper knows only its opaque
// id, which is unique across every task on the machine; the CLI finds the task
// that started it, whatever directory the helper is working in.

import type { Ctx } from "../ctx.ts"
import { type FiledHelper, type Helper, helperMinutes } from "./briefs.ts"
import { type BuildPlace, buildPlace } from "./git/build-place.ts"
import { type Activity, activity, reportBuild, runningNow } from "./helpers-activity.ts"
import { reportProgress } from "./helpers-progress.ts"
import { helperResultFile, rememberHelperOffers, saveHelperResult } from "./helpers-results.ts"
import {
  archiveSet,
  type HelperFile,
  type HelperLine,
  helperLines,
  helpersLockPath,
  helpersPath,
  readHelperFile,
  rememberSet,
} from "./helpers-store.ts"
import { isOneStepType } from "./task/kinds.ts"
import { loadTask, type Task } from "./task/store.ts"

export {
  type Activity,
  activity,
  helperLines,
  helperResultFile,
  rememberHelperOffers,
  reportBuild,
  reportProgress,
  runningNow,
  saveHelperResult,
}

/** A Chat's or review's set with a helper that has not ended: a new helper joins it. */
const stillRunsInChat = (previous: HelperFile, task: Task): boolean =>
  isOneStepType(task.type) &&
  previous.stage === task.stage &&
  previous.ids.some((id) => previous.lines[id]?.done !== true)

function mergeHelperRoles(
  kept: readonly string[],
  previous: HelperFile | null,
  helpers: readonly (Helper | FiledHelper)[],
): NonNullable<HelperFile["roles"]> {
  const roles: NonNullable<HelperFile["roles"]> = {}
  for (const id of kept) {
    const before = previous?.roles?.[id]
    if (before !== undefined) roles[id] = before
  }
  for (const helper of helpers) {
    if (helper.id !== undefined) roles[helper.id] = helper.role
  }
  return roles
}

function mergeHelperOffers(
  previous: HelperFile | null,
  current: Set<string>,
  helpers: readonly (Helper | FiledHelper)[],
): Record<string, FiledHelper> {
  const offers = Object.fromEntries(
    Object.entries(previous?.offers ?? {}).filter(([id]) => current.has(id)),
  )
  for (const helper of helpers) {
    if (!helper.id || !helper.brief_file) continue
    const { brief: _brief, ...offer } = helper as Helper
    offers[helper.id] = { ...offer, brief_file: helper.brief_file }
  }
  return offers
}

/**
 * A new set replaces the last one, except in a Chat or review whose helpers still run: they keep
 * their ids and lines, so `progress done --agent <id>` is still accepted.
 */
export async function startHelpers(
  ctx: Ctx,
  task: Task,
  helpers: (Helper | FiledHelper)[],
): Promise<void> {
  if (helpers.every((helper) => helper.id === undefined)) return
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(helpersLockPath(task), async () => {
    if (isOneStepType(task.type)) {
      const current = await loadTask(
        ctx,
        { root: task.repoRoot, id: task.repoId, commonDir: "" },
        task.slug,
      )
      if (current?.type !== task.type || current.stage !== "chat")
        throw new Error("This task left Chat before its helpers could start")
    }
    await startHelpersWithin(ctx, task, helpers)
  })
}

function collectRetired(previous: HelperFile | null, current: Set<string>): string[] {
  if (previous === null) return []
  const unfinished = previous.ids.filter((id) => previous.lines[id]?.done !== true)
  return [...new Set([...(previous.retired ?? []), ...unfinished])].filter((id) => !current.has(id))
}

function buildHelperFile(input: {
  task: Task
  previous: HelperFile | null
  joins: boolean
  now: number
  kept: readonly string[]
  ids: readonly string[]
  helpers: readonly (Helper | FiledHelper)[]
  place: BuildPlace | null
}): HelperFile {
  const { task, previous, joins, now, kept, ids, helpers, place } = input
  const lines: Record<string, HelperLine> = {}
  for (const id of kept) {
    if (previous?.lines[id] !== undefined) lines[id] = previous.lines[id]
  }
  const current = new Set([...kept, ...ids])
  const retired = collectRetired(previous, current)
  const roles = mergeHelperRoles(kept, previous, helpers)
  const offers = mergeHelperOffers(previous, current, helpers)
  const role = helpers[0]?.role
  const minutes = Math.max(
    ...helpers.map((h) => helperMinutes(h.role, h.minutes)),
    joins ? (previous?.minutes ?? 0) : 0,
  )
  return {
    started: joins && previous !== null ? previous.started : now,
    stage: task.stage,
    ...(role !== undefined ? { role } : {}),
    ...(Object.keys(roles).length > 0 ? { roles } : {}),
    minutes,
    ids: [...current],
    lines,
    ...(place !== null ? { place } : {}),
    ...(Object.keys(offers).length > 0 ? { offers } : {}),
    ...(retired.length > 0 ? { retired } : {}),
  }
}

async function startHelpersWithin(
  ctx: Ctx,
  task: Task,
  helpers: (Helper | FiledHelper)[],
): Promise<void> {
  const ids = helpers.map((h) => h.id).filter((id): id is string => id !== undefined)
  if (ids.length === 0) return
  const previous = await readHelperFile(ctx, task)
  const joins = previous !== null && stillRunsInChat(previous, task)
  if (previous !== null && !joins) {
    await rememberSet(ctx, previous)
    await archiveSet(ctx, task, previous)
  }
  const file = buildHelperFile({
    task,
    previous,
    joins,
    now: ctx.clock.now(),
    kept: joins ? previous.ids : [],
    ids,
    helpers,
    place: task.stage === "verify" ? await buildPlace(ctx, task) : null,
  })
  await ctx.fs.atomicWrite(helpersPath(task), `${JSON.stringify(file, null, 2)}\n`)
}
