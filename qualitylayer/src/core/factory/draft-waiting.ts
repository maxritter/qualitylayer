// The draft that waits for the person's Save or Discard, as the App and the command line see it.

import type { Ctx } from "../../ctx.ts"
import type { FactoryDraftSaved, FactoryDraftState } from "../../factory-contracts.ts"
import { factoryLeaseKey, runTaskLeaseKey } from "../run/lease-checks.ts"
import { activeRun, listRuns } from "../run/registry.ts"
import {
  type DraftPlace,
  discardFactoryDraft,
  readFactoryDraft,
  saveFactoryDraft,
} from "./draft.ts"

/** Whether an agent still works on this draft: without changes and without one there is none. */
export function agentWorksOnDraft(ctx: Ctx, place: DraftPlace, factory: string): boolean {
  const key = factoryLeaseKey({
    kind: "factory",
    project: place.projectId,
    checkout: place.checkoutId,
    factory,
    request: "",
  })
  return listRuns(ctx.home).some((run) => runTaskLeaseKey(run) === key && activeRun(ctx.home, run))
}

export async function waitingDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
): Promise<FactoryDraftState | null> {
  const draft = await readFactoryDraft(ctx, place, factory)
  const open = draft && (draft.files.length > 0 || agentWorksOnDraft(ctx, place, factory))
  return open ? draft : null
}

/** Save it into the repository; a saved draft goes, unless its agent works on. */
export async function saveWaitingDraft(
  ctx: Ctx,
  place: DraftPlace,
  factory: string,
  over: boolean,
): Promise<FactoryDraftSaved | null> {
  const result = await saveFactoryDraft(ctx, place, factory, over)
  if (result && "saved" in result && !agentWorksOnDraft(ctx, place, factory))
    await discardFactoryDraft(ctx, place, factory)
  return result
}
