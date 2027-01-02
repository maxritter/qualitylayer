import { realpath } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { editedPaths, shellPatchedPaths } from "../git/session-edits.ts"
import { capFolder, QUALITY_HOOK_PENDING_MAX, QUALITY_HOOK_SESSIONS_KEPT } from "../home-caps.ts"
import { deadlineIn } from "./deadline.ts"
import { baseFolder, textOf, writeBases } from "./hook-base.ts"
import { claimPendingBatch, runTurnCheck, settleTurn } from "./hook-batch.ts"
import {
  asObject,
  cleanHookPath,
  HOOK_LOCK,
  hookIdentity,
  type Payload,
  readQueue,
  writeQueue,
} from "./hook-queue.ts"
import { qualityProject } from "./project.ts"

/**
 * The agent kills a Stop hook at 10 s, and with it the workflow's own continuation. This check runs
 * last, so it ends by then: at most 5 s, and 8 s after this process started.
 */
const TURN_CHECK_MS = 5000
const HOOK_MS = 8000

type Edit = { key: string; root: string; hooks: string; local: string[] }

/** The real path; for a file about to be created, its name in its folder's real path. */
async function canonicalPath(full: string): Promise<string> {
  const folder = () => realpath(dirname(full)).catch(() => dirname(full))
  return realpath(full).catch(async () => join(await folder(), basename(full)))
}

/** The repository files one tool call names, for this native session; null when there are none. */
async function editTarget(ctx: Ctx, raw: unknown): Promise<Edit | null> {
  const payload = asObject(raw)
  if (!payload || payload.is_error === true || asObject(payload.tool_response)?.isError === true)
    return null
  const key = hookIdentity(ctx, payload)
  const paths = key
    ? [
        ...editedPaths(payload.tool_name, payload.tool_input),
        ...shellPatchedPaths(payload.tool_name, payload.tool_input),
      ]
    : []
  if (!key || !paths.length) return null
  const project = await qualityProject(ctx)
  if (!project) return null
  const givenCwd = typeof payload.cwd === "string" ? payload.cwd : ctx.env.cwd()
  const cwd = await realpath(givenCwd).catch(() => givenCwd)
  const canonical = await Promise.all(paths.map((path) => canonicalPath(resolve(cwd, path))))
  const local = canonical.flatMap((path) => cleanHookPath(project.root, cwd, path) ?? [])
  if (!local.length) return null
  return { key, root: project.root, hooks: join(project.folder, "hooks"), local }
}

/** Whether the session works on a task; asked only where the tool call edits a file. */
type InTask = () => Promise<boolean>

/** Records only named writes from this native session; no checker runs on a tool event. */
export async function recordQualityEdit(ctx: Ctx, raw: unknown, forTask: InTask): Promise<void> {
  const edit = await editTarget(ctx, raw)
  if (edit) await enqueueHookEdits(ctx, edit, { before: false, task: await forTask() })
}

/**
 * Before an edit runs: keeps each named file as it is now, unless an unchecked edit already waits,
 * so turn end compares with the code before the turn. The file is queued at once: the hook after the
 * edit may run in the background and miss the turn's end.
 */
export async function recordQualityBase(ctx: Ctx, raw: unknown, forTask: InTask): Promise<void> {
  const edit = await editTarget(ctx, raw)
  if (edit) await enqueueHookEdits(ctx, edit, { before: true, task: await forTask() })
}

async function enqueueHookEdits(
  ctx: Ctx,
  { hooks: folder, key, root, local }: Edit,
  { before, task }: { before: boolean; task: boolean },
): Promise<void> {
  const file = join(folder, `${key}.json`)
  await ctx.fs.mkdir(folder)
  const first = !(await ctx.fs.exists(file))
  await ctx.fs.withLock(
    `${file}.lock`,
    async () => {
      const queue = await readQueue(ctx, file)
      queue.sequence++
      const pending = new Map(queue.pending.map((entry) => [entry.path, entry]))
      const fresh = before ? local.filter((path) => !pending.has(path)) : []
      if (fresh.length > 0)
        await writeBases(
          ctx,
          baseFolder(folder, key),
          await Promise.all(
            fresh.map(async (path) => [path, await textOf(ctx, root, path)] as const),
          ),
        )
      for (const path of local) {
        // Past the cap, Verify checks the whole change.
        if (!pending.has(path) && pending.size >= QUALITY_HOOK_PENDING_MAX) continue
        pending.set(path, { path, version: queue.sequence, ...(task ? { task } : {}) })
      }
      queue.pending = [...pending.values()]
      await writeQueue(ctx, file, queue)
    },
    HOOK_LOCK,
  )
  if (first) {
    const dropped = await ctx.fs.withLock(
      join(folder, ".cap.lock"),
      () =>
        capFolder(
          ctx,
          folder,
          QUALITY_HOOK_SESSIONS_KEPT - 1,
          (name) => name !== `${key}.json` && /^[a-f0-9]{64}\.json$/.test(name),
        ),
      HOOK_LOCK,
    )
    for (const name of dropped)
      await ctx.fs.remove(baseFolder(folder, name.replace(/\.json$/, ""))).catch(() => {})
  }
}

async function existingHookTarget(
  ctx: Ctx,
  payload: Payload,
): Promise<{ root: string; file: string; key: string; hooks: string } | null> {
  const key = hookIdentity(ctx, payload)
  const project = key ? await qualityProject(ctx, { existingHook: key }) : null
  if (!key || !project) return null
  const hooks = join(project.folder, "hooks")
  const file = join(hooks, `${key}.json`)
  return (await ctx.fs.exists(file)) ? { root: project.root, file, key, hooks } : null
}

/**
 * A Stop that already continues the turn (Claude Code's and Codex's `stop_hook_active`,
 * Antigravity's `continuationActive`) or that the person interrupted asks nothing more.
 */
function isInterruptedTurn(payload: Payload | null): boolean {
  if (!payload || payload.stop_hook_active === true || payload.continuation_active === true)
    return true
  return payload.reason === "interrupted" || payload.reason === "user_interrupt"
}

/**
 * At turn end: checks the files this session edited against the code before the turn and returns
 * the words that continue the turn when it added or worsened findings; null otherwise. Old debt in
 * an edited file says nothing, and neither does a check that is missing, slow or broken: its files
 * stay queued until their next edit. `startedMs` is when this hook began on `performance.now()`'s clock.
 * Outside a task (`inTask`), what was edited for one is settled: it was checked and approved there.
 */
export async function qualityTurnContinuation(
  ctx: Ctx,
  raw: unknown,
  startedMs = performance.now(),
  inTask = true,
): Promise<string | null> {
  const payload = asObject(raw)
  if (isInterruptedTurn(payload)) return null
  const target = await existingHookTarget(ctx, payload as Payload)
  if (!target) return null
  const time = Math.min(TURN_CHECK_MS, startedMs + HOOK_MS - performance.now())
  // No time for a real answer: the edits wait for the next turn's end.
  if (time < 1000) return null
  const claimed = await claimPendingBatch(ctx, target.file)
  const batch = claimed.filter(({ task }) => inTask || !task)
  if (!batch.length) return null
  const check = await runTurnCheck(
    ctx,
    target.root,
    baseFolder(target.hooks, target.key),
    batch.map((entry) => entry.path),
    deadlineIn(time),
  )
  return settleTurn(ctx, target.file, batch, check)
}
