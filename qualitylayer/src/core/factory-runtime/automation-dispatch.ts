// The task an enabled automation starts when its trigger fires.

import type { Ctx } from "../../ctx.ts"
import type { FactoryAutomationDef, FactoryRef } from "../../factory-contracts.ts"
import type { PrDeltaItem } from "./forge-pr-delta.ts"

export type InboundDispatchCallback = (input: {
  ref: FactoryRef
  automation: FactoryAutomationDef
  eventKey: string
  coalescedCount: number
  untrustedEnvelope: string
  prDelta?: PrDeltaItem
  checkoutRoot?: string
  definitionDigest?: string
}) => Promise<void>

/**
 * Default production dispatcher for enabled inbound factory automations:
 * pins `factory.lock.json` with `trigger.kind: "automation"` and creates exactly one visible
 * `factory-v1` task in the matching checkout (never silently drops triggers or fakes dispatch!).
 */
export async function dispatchInboundAutomationTask(
  ctx: Ctx,
  input: Parameters<InboundDispatchCallback>[0],
): Promise<void> {
  if (input.automation.dispatchMode === "run-log")
    throw Error("Run-log automations cannot create tasks")
  if (!input.checkoutRoot) {
    throw new Error(
      `Cannot dispatch automation "${input.automation.id}" without a resolved checkout root.`,
    )
  }
  const [{ factoryEngine }, { readStandardOverlay }, { resolveRepo }, { createTask }] =
    await Promise.all([
      import("../factory/index.ts"),
      import("../factory/overlay.ts"),
      import("../paths.ts"),
      import("../task/store.ts"),
    ])
  const repoCtx: Ctx = { ...ctx, env: { ...ctx.env, cwd: () => input.checkoutRoot as string } }
  const repo = await resolveRepo(repoCtx)
  if (!repo.ok) throw new Error(repo.error.message)
  const { revision } = await readStandardOverlay(repoCtx)
  const selection = {
    ref: input.ref,
    definitionDigest: input.definitionDigest ?? "",
    overlayRevision: revision,
    parameters: {},
  }
  const factoryRun = await factoryEngine.pinFactoryClosure(repoCtx, selection, {
    kind: "automation",
    automationId: input.automation.id,
    eventKey: input.eventKey,
    coalescedCount: input.coalescedCount,
  })
  const title = input.prDelta
    ? `PR #${input.prDelta.number}: ${input.prDelta.title}`
    : `${input.automation.id} (${input.eventKey})`
  // A pull request's title is its author's words: the agent reads it inside the envelope only.
  const about = input.prDelta ? `${input.automation.id}: PR #${input.prDelta.number}` : title
  await createTask(repoCtx, repo.data, `${about}\n\n${input.untrustedEnvelope}`, {
    title,
    answers: "app",
    approvals: "app",
    factory: selection,
    factoryRun,
  })
}
