// Immutable content-addressed pinFormat: 2 store (`factory.lock.json`) and append-only execution
// journal (`factory-journal.ndjson`). Fails closed on older/unknown pin formats or corrupted state.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { taskRuntimeDir } from "../paths.ts"
import { assertSafeRuntimeId, factoryLockPath, factoryRunsDir, stagedPinDir } from "./paths.ts"
import {
  assertValidPinRecord,
  PIN_FORMAT_VERSION,
  type PinStoreRecord,
  REDUCER_VERSION,
  readFactoryPin,
} from "./pin-record.ts"
import { writeRunIndexEntry } from "./run-index.ts"
import { appendFactoryJournal } from "./run-journal.ts"

export {
  FactoryPinError,
  type PinStoreRecord,
  readFactoryPin,
  sha256Text,
} from "./pin-record.ts"
export { listFactoryRuns, locateFactoryRunDir } from "./run-index.ts"
export {
  appendFactoryJournal,
  appendFactoryOutbox,
  type FactoryOutboxIntent,
  readFactoryJournal,
  readFactoryOutbox,
} from "./run-journal.ts"

/** Stage an immutable factory pin before task reservation completes (crash-safe launch transaction). */
export async function stageFactoryPin(
  ctx: Ctx,
  run: ResolvedFactoryRun,
  options: {
    launchId?: string
    pinnedComponentViews?: Record<string, { html: string; viewDigest: string }>
  } = {},
): Promise<{ launchId: string; stagingDir: string; record: PinStoreRecord }> {
  const launchId = options.launchId ?? `launch-${randomUUID().slice(0, 12)}`
  const dir = stagedPinDir(ctx, run.projectId, launchId)
  const record: PinStoreRecord = assertValidPinRecord({
    pinFormat: PIN_FORMAT_VERSION,
    reducerVersion: REDUCER_VERSION,
    run,
    appliedInputIds: [],
    ...(options.pinnedComponentViews ? { pinnedComponentViews: options.pinnedComponentViews } : {}),
  })
  await ctx.fs.mkdir(dir)
  await ctx.fs.atomicWrite(factoryLockPath(dir), `${JSON.stringify(record, null, 2)}\n`)
  return { launchId, stagingDir: dir, record }
}

/**
 * Bind a staged factory pin atomically into the reserved task (or standalone run) directory and
 * register it in the project's run index.
 */
export async function bindStagedFactoryPin(
  ctx: Ctx,
  projectId: string,
  launchId: string,
  target: { taskSlug: string } | { standaloneRunId: string },
): Promise<{ runDir: string; record: PinStoreRecord }> {
  const sDir = stagedPinDir(ctx, projectId, launchId)
  const staged = assertValidPinRecord(JSON.parse(await ctx.fs.readFile(factoryLockPath(sDir))))
  const boundRun: ResolvedFactoryRun =
    "taskSlug" in target ? { ...staged.run, taskSlug: target.taskSlug } : staged.run
  const boundRecord: PinStoreRecord = { ...staged, run: boundRun }
  const runDir =
    "taskSlug" in target
      ? taskRuntimeDir(ctx, projectId, target.taskSlug)
      : join(factoryRunsDir(ctx, projectId), assertSafeRuntimeId(target.standaloneRunId, "runId"))

  await ctx.fs.mkdir(runDir)
  await ctx.fs.atomicWrite(factoryLockPath(runDir), `${JSON.stringify(boundRecord, null, 2)}\n`)
  await appendFactoryJournal(ctx, runDir, {
    seq: 1,
    ts: ctx.clock.now(),
    runId: boundRun.runId,
    revision: boundRun.revision,
    inputId: `pin:${launchId}`,
    event: "factory_run_pinned",
    stageId: boundRun.executingStageId,
    attemptId: boundRun.executingAttemptId,
    detail: {
      factoryId: boundRun.factoryId,
      definitionDigest: boundRun.definitionDigest,
      pinFormat: PIN_FORMAT_VERSION,
    },
  })
  await writeRunIndexEntry(ctx, boundRun, runDir)
  await ctx.fs.remove(sDir).catch(() => {})
  return { runDir, record: boundRecord }
}

/** Write a pin record directly into a target run directory (when reservation already exists). */
export async function writeFactoryPin(
  ctx: Ctx,
  runDir: string,
  record: PinStoreRecord,
): Promise<PinStoreRecord> {
  const valid = assertValidPinRecord(record)
  await ctx.fs.mkdir(runDir)
  await ctx.fs.atomicWrite(factoryLockPath(runDir), `${JSON.stringify(valid, null, 2)}\n`)
  await writeRunIndexEntry(ctx, valid.run, runDir)
  return valid
}

/** Read only the ResolvedFactoryRun from a task runtime folder, returning null if none exists. */
export async function readTaskFactoryRun(
  ctx: Ctx,
  runtimeDir: string,
): Promise<ResolvedFactoryRun | null> {
  const record = await readFactoryPin(ctx, runtimeDir)
  return record ? record.run : null
}
