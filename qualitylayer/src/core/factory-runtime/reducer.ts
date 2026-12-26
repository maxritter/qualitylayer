// Single locked zero-token factory execution reducer (`advanceFactoryRun`).
// Runs exclusively under `factory-transition.lock` (never held across agents, shell checks, or forge I/O):
// - Enforces `(expectedRevision, inputId)` idempotency and 409 revision conflicts.
// - Validates completable graph invariants (`final: true` non-skippable approval gate + bounded cycles).
// - Refuses, records and withdraws the person's decisions; where the run goes next (`#engine`) is
//   checked against them before anything is saved.
// - Disables passive chat `"approve..."` decisions on factory gates.
// - Strictly separates human `Approve` (`kind: "approve"`) from `pr.create` (`kind: "publish"`).

import { join } from "node:path"
import { reduce } from "#engine"
import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { ReducerInput, ReducerResult } from "../engine-client/contract.ts"
import { assertCompletableGraph } from "./completable-graph.ts"
import { changedFilesSince } from "./conditions.ts"
import { type Refusal, settleDecision } from "./decisions.ts"
import { engineOverstep } from "./engine-check.ts"
import {
  appendFactoryJournal,
  appendFactoryOutbox,
  type PinStoreRecord,
  readFactoryPin,
  writeFactoryPin,
} from "./pin-store.ts"
import { collectStages } from "./stage-map.ts"

export type {
  ReducerEvent,
  ReducerInput,
  ReducerResult,
  SuiteFact,
} from "../engine-client/contract.ts"
export { assertCompletableGraph } from "./completable-graph.ts"

/** New commits or feedback on the change take back an approval already given. */
function withdrawApprovals(run: ResolvedFactoryRun, now: number): ReducerResult {
  // Visual pin feedback or new commits invalidate any pending/approved final approve gate!
  const updatedAttempts = run.attempts.map((a) => {
    if (a.attemptId !== run.executingAttemptId) return a
    return {
      ...a,
      gates: a.gates.map((g) =>
        g.kind === "approve" && g.state === "approved"
          ? {
              ...g,
              state: "pending" as const,
              revisionDigest: `${run.definitionDigest.slice(0, 12)}:r${run.revision + 1}`,
            }
          : g,
      ),
    }
  })
  const nextRun: ResolvedFactoryRun = {
    ...run,
    revision: run.revision + 1,
    status: run.status === "completed" ? "waiting-human" : run.status,
    attempts: updatedAttempts,
    updatedAt: now,
  }
  return { ok: true, applied: true, duplicate: false, run: nextRun, intents: [] }
}

/** Why an input is not taken at all: the run moved on, or its factory cannot finish safely. */
function inputRefusal(run: ResolvedFactoryRun, input: ReducerInput): Refusal | null {
  if (input.expectedRevision !== run.revision)
    return {
      ok: false,
      code: "conflict",
      message: `Revision mismatch: expected ${input.expectedRevision}, current ${run.revision}.`,
      currentRevision: run.revision,
    }
  const graph = assertCompletableGraph(run.pinnedSpec)
  return graph.ok ? null : { ok: false, code: "invalid_graph", message: graph.message }
}

function reduceRun(
  record: PinStoreRecord,
  input: ReducerInput,
  now: number,
  files: readonly string[] | null,
): ReducerResult {
  const { run } = record
  if (record.appliedInputIds.includes(input.inputId))
    return { ok: true, applied: false, duplicate: true, run, intents: [] }
  const refused = inputRefusal(run, input)
  if (refused !== null) return refused
  const { event } = input
  if (event.type === "candidate.invalidated") return withdrawApprovals(run, now)
  const decision = event.type === "gate.decided" || event.type === "publish.confirm"
  const settled = decision ? settleDecision(run, event, now) : { ok: true as const, run }
  if (!settled.ok) return settled
  const answer = reduce(settled.run, event, now, files)
  const overstep = answer.ok ? engineOverstep(settled.run, answer.run) : null
  return overstep === null ? answer : { ok: false, code: "rejected", message: overstep }
}

/**
 * Single locked reducer entry point. Acquires `factory-transition.lock` inside `runDir`, validates revision and
 * inputId idempotency, commits updated `factory.lock.json` + journal + outbox atomically, and
 * releases the lock immediately (NEVER holding `factory-transition.lock` across agents, checks, or forge I/O).
 */
export async function advanceFactoryRun(
  ctx: Ctx,
  runDir: string,
  input: ReducerInput,
  beforeCommit?: (run: ResolvedFactoryRun) => Promise<boolean>,
): Promise<ReducerResult> {
  const snapshot = input.changedFiles ? null : await readFactoryPin(ctx, runDir)
  const files =
    input.changedFiles ??
    (snapshot &&
    [...collectStages(snapshot.run.pinnedSpec).values()].some(({ stage }) => stage.when)
      ? await changedFilesSince(
          ctx,
          input.repoRoot ?? ctx.env.cwd(),
          input.baseRef ?? snapshot.run.gitHeadAtStart ?? "HEAD",
        )
      : null)
  const lockFile = join(runDir, "factory-transition.lock")
  await ctx.fs.mkdir(runDir)
  return ctx.fs.withLock(lockFile, async () => {
    const existing = await readFactoryPin(ctx, runDir)
    if (!existing) {
      return { ok: false, code: "not_found", message: "No pinned factory run found." }
    }
    const now = ctx.clock.now()
    const outcome = reduceRun(existing, input, now, files)
    if (!outcome.ok || !outcome.applied) return outcome

    if (beforeCommit && !(await beforeCommit(outcome.run)))
      return { ok: false, code: "rejected", message: "Task transition failed." }
    const nextApplied = [...existing.appliedInputIds, input.inputId].slice(-500)
    await writeFactoryPin(ctx, runDir, {
      ...existing,
      run: outcome.run,
      appliedInputIds: nextApplied,
    })
    await appendFactoryJournal(ctx, runDir, {
      seq: nextApplied.length + 1,
      ts: now,
      runId: outcome.run.runId,
      revision: outcome.run.revision,
      inputId: input.inputId,
      event: input.event.type,
      stageId: outcome.run.executingStageId,
      attemptId: outcome.run.executingAttemptId,
    })
    for (const intent of outcome.intents) {
      await appendFactoryOutbox(ctx, runDir, intent)
    }
    return outcome
  })
}
