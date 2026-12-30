// A wake-up of a session that ended: its own conversation goes on, unless it is long or its record is gone.
// Then a fresh session starts from the task's files.

import { join } from "node:path"
import { nativeRun, readConversation } from "../core/conversation/service.ts"
import { readJson } from "../core/handoff/outside.ts"
import { type ProcessRow, sessionDir, workflowOwnerKey } from "../core/live/record.ts"
import { taskRuntimeDir } from "../core/paths.ts"
import type { RunRecord, StartRequest } from "../core/run/contracts.ts"
import { nativeSessionFile } from "../core/run/control.ts"
import { effectiveNativeSettings } from "../core/run/effective-native-settings.ts"
import { freshPermission } from "../core/run/fresh.ts"
import { pidAlive } from "../core/self.ts"
import { NotResumed } from "../core/ship/pr-wake.ts"
import { keyOf } from "../core/task/binding.ts"
import type { Ctx } from "../ctx.ts"
import { BYPASS } from "./pull-request-wake.ts"
import { verifyResumeBranch } from "./runs-resume.ts"

/** Another session has taken the step and lives, in a terminal or in the App: the task is in its hands. */
export async function takenByAnother(ctx: Ctx, id: string, run: RunRecord): Promise<boolean> {
  const [repo = "", slug = ""] = id.split("~")
  const runtimeDir = taskRuntimeDir(ctx, repo, slug)
  const owner = await workflowOwnerKey(ctx, { runtimeDir })
  if (owner === null || (run.nativeSession && keyOf(run.nativeSession) === owner)) return false
  const process = await readJson<ProcessRow>(
    ctx,
    join(sessionDir(runtimeDir, owner), "process.json"),
  )
  return process !== null && pidAlive(process.pid)
}

/** Reading a conversation this long again costs more than starting from the task's files. */
const LONG_CONVERSATION_TOKENS = 100_000
const CONVERSATION_PARTS = 50

/** One read takes a part of a long record: read on to its end, where the size of the context stands. */
function isLong(ctx: Ctx, run: RunRecord): boolean {
  if (!nativeRun(run)) return false
  for (let part = 0; part < CONVERSATION_PARTS; part++) {
    const { usage, hasMore } = readConversation(ctx, run)
    if (!hasMore) return (usage?.contextUsed ?? 0) >= LONG_CONVERSATION_TOKENS
  }
  return true
}

/**
 * The start of a fresh session in place of a stopped one that is long, or whose record is gone: the same
 * agent and settings, on the task's files. Null when the old one is resumed.
 */
async function freshForWake(ctx: Ctx, run: RunRecord): Promise<StartRequest | null> {
  if (nativeSessionFile(ctx, run) !== null && !isLong(ctx, run)) return null
  await verifyResumeBranch(ctx, run, undefined, true)
  const permission = freshPermission(ctx, run)
  if (permission.perm === "bypass") throw new NotResumed(BYPASS)
  const task = run.task ?? (run.purpose.kind === "task" ? run.purpose.task : "")
  return {
    agent: run.agent,
    cwd: run.cwd,
    purpose: { kind: "task", task },
    idempotencyKey: `wake:${run.id}:${run.generation}`,
    works: "checkout",
    settings: { ...run.settings, ...effectiveNativeSettings(ctx, run), ...permission },
  }
}

/** Bring a stopped session up for a wake-up: resumed, or begun afresh. */
export async function upForWake(
  ctx: Ctx,
  run: RunRecord,
  how: {
    resume: () => Promise<RunRecord>
    start: (request: StartRequest) => Promise<RunRecord>
  },
): Promise<RunRecord> {
  const fresh = await freshForWake(ctx, run)
  return fresh === null ? how.resume() : how.start(fresh)
}
