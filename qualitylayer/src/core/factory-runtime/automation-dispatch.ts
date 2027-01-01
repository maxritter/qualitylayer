// The task an enabled automation starts when its trigger fires.

import type { Ctx } from "../../ctx.ts"
import type { FactoryAutomationDef, FactoryRef } from "../../factory-contracts.ts"
import type { PrDeltaItem } from "./forge-pr-delta.ts"
import type { FrozenCopy } from "./local-state-shape.ts"
import type { StageWork } from "./round-work.ts"
import { changeSchedulerEntry } from "./scheduler-state.ts"

export type InboundDispatchCallback = (input: {
  ref: FactoryRef
  automation: FactoryAutomationDef
  eventKey: string
  coalescedCount: number
  untrustedEnvelope: string
  prDelta?: PrDeltaItem
  checkoutRoot?: string
  definitionDigest?: string
  /** For a background factory: what each stage has open; a round takes it up. */
  work?: StageWork[]
  /** For a round: the copy of the repository its commands run in. */
  frozen?: FrozenCopy
  /** For a round: what the trigger saw change, marked as data. */
  changes?: string
  /** What a task for it is called, behind the trigger's name. */
  title?: string
  /** A schedule's next time waits for the change this opens. */
  waitedFor?: boolean
}) => Promise<unknown>

/** What a dispatch made: the task and its run. */
export type Dispatched = { task: string; run: string }

/** Why nothing starts for now, though nothing is wrong: the trigger waits instead of failing. */
export class HeldBack extends Error {}

/** A start that failed once its task was there: what it was for counts as taken up. */
export class StartedInPart extends Error {}

/** The factory as it is now, pinned for the task an automation starts, and the checkout it starts in. */
export async function pinnedLaunch(ctx: Ctx, input: Parameters<InboundDispatchCallback>[0]) {
  if (!input.checkoutRoot) {
    throw new Error(
      `Cannot dispatch automation "${input.automation.id}" without a resolved checkout root.`,
    )
  }
  const [{ factoryEngine }, { readStandardOverlay }, { resolveRepo }] = await Promise.all([
    import("../factory/index.ts"),
    import("../factory/overlay.ts"),
    import("../paths.ts"),
  ])
  const repoCtx: Ctx = { ...ctx, env: { ...ctx.env, cwd: () => input.checkoutRoot as string } }
  const repo = await resolveRepo(repoCtx)
  if (!repo.ok) throw new Error(repo.error.message)
  const { revision } = await readStandardOverlay(repoCtx)
  const factory = {
    ref: input.ref,
    definitionDigest: input.definitionDigest ?? "",
    overlayRevision: revision,
    parameters: {},
  }
  const factoryRun = await factoryEngine.pinFactoryClosure(repoCtx, factory, {
    kind: "automation",
    automationId: input.automation.id,
    eventKey: input.eventKey,
    coalescedCount: input.coalescedCount,
    ...(input.frozen ? { commandsFrom: input.frozen } : {}),
  })
  return { repoCtx, repo: repo.data, factory, factoryRun }
}

/**
 * Default production dispatcher for enabled inbound factory automations:
 * pins `factory.lock.json` with `trigger.kind: "automation"` and creates exactly one visible
 * `factory-v1` task in the matching checkout (never silently drops triggers or fakes dispatch!).
 * A background factory's work is a round in a process of its own (round.ts).
 */
export async function dispatchInboundAutomationTask(
  ctx: Ctx,
  input: Parameters<InboundDispatchCallback>[0],
): Promise<Dispatched> {
  if (input.work) {
    const [{ startRound }, { roundParts }] = await Promise.all([
      import("./round.ts"),
      import("./round-parts.ts"),
    ])
    return startRound(ctx, input, input.work, roundParts)
  }
  if (input.automation.dispatchMode === "run-log")
    throw Error("Run-log automations cannot create tasks")
  const { repoCtx, repo, factory, factoryRun } = await pinnedLaunch(ctx, input)
  const { createTask } = await import("../task/store.ts")
  const { automation, prDelta, eventKey } = input
  const title = prDelta
    ? `PR #${prDelta.number}: ${prDelta.title}`
    : `${automation.id}: ${input.title ?? eventKey}`
  // A pull request's title is its author's words: the agent reads it inside the envelope only.
  const about = prDelta ? `${automation.id}: PR #${prDelta.number}` : title
  const { slug } = await createTask(repoCtx, repo, `${about}\n\n${input.untrustedEnvelope}`, {
    title,
    answers: "app",
    approvals: "app",
    factory,
    factoryRun,
  })
  if (input.waitedFor)
    await changeSchedulerEntry(ctx, input.ref, automation.id, (kept) => ({ ...kept, opened: slug }))
  return { task: slug, run: factoryRun.runId }
}
