// The lesson block a session starts with: the pinned lessons of its repository and the ones that
// match its first message, fenced as untrusted text and cut to 3 KiB. The prompt hook, the
// compaction hook and the Pi and OpenCode plugins all ask for it here. `memory-sessions.json` in the
// QualityLayer home remembers which sessions were served, by lesson id and time, never by message.

import { realpathSync } from "node:fs"
import { basename, join } from "node:path"
import { readTaskMemoryPolicy } from "./core/factory-runtime/memory-policy.ts"
import type { MemoryService } from "./core/memory/index.ts"
import { noteUse } from "./core/memory/usage.ts"
import { type RepoRef, resolveRepo } from "./core/paths.ts"
import { resolveBoundTask } from "./core/task/store.ts"
import type { Ctx } from "./ctx.ts"
import type { EffectiveMemoryPolicy } from "./factory-contracts.ts"
import { PERSONAL_PROJECT } from "./memory-contracts.ts"
import { memoryService } from "./memory-runtime.ts"
import {
  type BlockReason,
  type LessonAccess,
  type LessonStore,
  loadMatchedLessons,
  loadPinnedLessons,
} from "./memory-session-lessons.ts"
import {
  fitSessionBlock,
  HINT,
  readSessions,
  SESSION_ID,
  type SessionEntry,
  updateSessions,
} from "./memory-session-store.ts"

export type { BlockReason }
export type SessionBlock = { text: string; ids: string[] } | { text: null; issue?: string }

const LOOKUP_TIMEOUT_MS = 2000
const ISSUE = "Project memory is unavailable. The message goes on; check Settings → Memory."

/**
 * Marks a session as compacted: the next return point sends it its lessons again. With
 * `servedOnly`, a session the lookup never saw is left unmarked, so it gets no block.
 */
export async function markCompacted(
  ctx: Ctx,
  session: string,
  options: { servedOnly?: boolean } = {},
): Promise<void> {
  if (!SESSION_ID.test(session)) return
  const now = ctx.clock.now()
  await updateSessions(ctx, session, (sessions) => {
    const entry = sessions[session]
    if (entry) sessions[session] = { ...entry, compactAt: now }
    else if (!options.servedOnly) sessions[session] = { servedAt: now, compactAt: now, matched: [] }
  })
}

type Found = { block: { text: string; ids: string[] } | null; matched: string[] }
const NOTHING: Found = { block: null, matched: [] }

type Opened = { service?: MemoryService; abandoned?: boolean }
type Opening = { make: () => MemoryService; opened: Opened; taskCtx?: Ctx }
const ALL_LESSONS: LessonAccess = { project: true, personal: true }

function accessUnder(policy: EffectiveMemoryPolicy | null): LessonAccess | null {
  if (!policy) return ALL_LESSONS
  const access = { project: policy.canReadProject, personal: policy.canReadPersonal }
  return access.project || access.personal ? access : null
}

/** What the bound task's stage may read, or null when no lesson is looked up. */
async function readBoundAccess(
  taskCtx: Ctx | undefined,
  repo: RepoRef,
  opened: Opened,
): Promise<LessonAccess | null> {
  if (!taskCtx) return ALL_LESSONS
  const boundTask = await resolveBoundTask(taskCtx, repo).catch(() => null)
  if (opened.abandoned) return null
  if (!boundTask) return ALL_LESSONS
  const policy = (await readTaskMemoryPolicy(taskCtx, boundTask.runtimeDir))?.policy ?? null
  return opened.abandoned ? null : accessUnder(policy)
}

async function startService(ctx: Ctx, { make, opened }: Opening): Promise<MemoryService | null> {
  // A machine that never saved a lesson has no catalog, and a message does not create one.
  if (!(await ctx.fs.exists(join(ctx.home, "memory", "catalog.sqlite"))) || opened.abandoned)
    return null
  const service = make()
  opened.service = service
  // The caller gave up while this lookup was still resolving: it has already cleaned up, so a
  // service made now is closed here and nothing more is read.
  if (opened.abandoned) {
    await service.close().catch(() => {})
    return null
  }
  return service
}

async function openReadyService(ctx: Ctx, opening: Opening): Promise<LessonStore | null> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok || opening.opened.abandoned) return null
  const access = await readBoundAccess(opening.taskCtx, repo.data, opening.opened)
  if (!access) return null
  const service = await startService(ctx, opening)
  if (!service) return null
  const project = repo.data.id
  await service.registerProject({
    id: project,
    automatic: true,
    name: basename(repo.data.root),
    root: repo.data.root,
  })
  await service.registerPersonal()
  const settings = await service.settings({})
  if (!settings.enabled || settings.sessions === false) return null
  return { service, project, access }
}

async function find(
  ctx: Ctx,
  input: { message?: string; reason: BlockReason; session?: string },
  known: SessionEntry | undefined,
  opening: Opening,
): Promise<Found> {
  const store = await openReadyService(ctx, opening)
  if (!store) return NOTHING
  const { service, project, access } = store
  const pinned = await loadPinnedLessons(store)
  const pins = new Set(pinned.map((lesson) => lesson.id))
  const matched = await loadMatchedLessons(store, input, known, pins)
  const ids = matched.map((lesson) => lesson.id)
  if (pinned.length + matched.length === 0) {
    // Nothing to show, but the agent still learns that lessons exist and how to search them.
    const projectTotal = access.project ? (await service.overview(project)).total : 0
    const personalTotal = access.personal ? (await service.overview(PERSONAL_PROJECT)).total : 0
    const total = projectTotal + personalTotal
    return { block: total > 0 ? { text: HINT, ids: [] } : null, matched: ids }
  }
  // A lesson whose files changed since it was checked says so on its line; Git is read once per HEAD.
  const states = await service.sources(project).catch(() => null)
  const changed = new Set(
    [...pinned, ...matched]
      .filter((row) => states?.get(row.id)?.state === "changed")
      .map((row) => row.id),
  )
  const block = fitSessionBlock(pinned, matched, changed)
  await noteUse(service, block.ids)
  // Only what the 3 KiB block kept was sent; a compaction sends back exactly that.
  return { block, matched: block.ids.filter((id) => !pins.has(id)) }
}

/** Fails when the work is still running after `ms`; the timer never keeps a hook process alive. */
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  work.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The lesson lookup ran out of time")), ms)
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The block for a session, or `null` text when it must not be sent: sessions off, memory paused, no
 * Git repository, no lessons, a session already served (or, after a compaction, one never marked),
 * or a lookup that failed or ran out of time. It never throws.
 */
export async function sessionBlock(
  ctx: Ctx,
  input: { cwd: string; session: string; message?: string; reason: BlockReason },
  options: { make?: () => MemoryService; timeoutMs?: number } = {},
): Promise<SessionBlock> {
  if (!SESSION_ID.test(input.session)) return { text: null }
  const known = (await readSessions(ctx)).sessions[input.session]
  if (input.reason === "first" ? known !== undefined : known?.compactAt === undefined)
    return { text: null }
  const opened: Opened = {}
  let found: Found = NOTHING
  let issue: string | undefined
  try {
    let where = input.cwd
    try {
      where = realpathSync(input.cwd)
    } catch {
      // The directory as the agent names it is used as it is.
    }
    const scoped: Ctx = {
      ...ctx,
      env: {
        get: (name) => (name === "QUALITYLAYER_TASK" ? undefined : ctx.env.get(name)),
        cwd: () => where,
      },
    }
    const taskCtx: Ctx = { ...ctx, env: { ...ctx.env, cwd: () => where } }
    found = await within(
      find(scoped, input, known, {
        make: options.make ?? (() => memoryService(scoped)),
        opened,
        taskCtx,
      }),
      options.timeoutMs ?? LOOKUP_TIMEOUT_MS,
    )
  } catch {
    issue = ISSUE
    found = { block: null, matched: known?.matched ?? [] }
  } finally {
    // Whatever is still running past here sees this and closes what it opens itself.
    opened.abandoned = true
    await opened.service?.close().catch(() => {})
  }
  try {
    const now = ctx.clock.now()
    await updateSessions(ctx, input.session, (sessions) => {
      sessions[input.session] = {
        servedAt: now,
        matched: found.matched,
        ...(issue ? { memory_issue: issue } : {}),
      }
    })
  } catch {
    // A session that cannot be recorded may be sent its lessons again; it is never failed.
  }
  return found.block ?? { text: null, ...(issue ? { issue } : {}) }
}
